import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';

interface ChatMessageInput {
  role: 'user' | 'model';
  text: string;
}

interface PageContextInput {
  url?: string;
  title?: string;
  excerpt?: string;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const MODEL_NAME = 'gemini-4-hydrogen';
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 4000;
const MAX_EXCERPT_CHARS = 6000;

function sanitizeMessages(raw: unknown): ChatMessageInput[] {
  if (!Array.isArray(raw)) return [];
  const clean: ChatMessageInput[] = [];

  for (const item of raw.slice(-MAX_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const role = record.role === 'model' ? 'model' : record.role === 'user' ? 'user' : null;
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    if (!role || !text) continue;
    clean.push({
      role,
      text: text.slice(0, MAX_MESSAGE_CHARS),
    });
  }

  return clean;
}

function sanitizePageContext(raw: unknown): PageContextInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const url = typeof record.url === 'string' ? record.url.trim().slice(0, 1024) : '';
  const title = typeof record.title === 'string' ? record.title.trim().slice(0, 300) : '';
  const excerpt =
    typeof record.excerpt === 'string' ? record.excerpt.trim().slice(0, MAX_EXCERPT_CHARS) : '';

  if (!url && !title && !excerpt) return null;
  return { url, title, excerpt };
}

function buildSystemInstruction(pageContext: PageContextInput | null): string {
  const base =
    'You are Relay AI, a concise, helpful assistant built into the Relay Web Proxy browser. ' +
    'Help users understand proxied web pages, inspect page content, troubleshoot HTTP/CORS/proxy errors, ' +
    'and answer general questions clearly. Keep answers crisp and well-structured without fabricating unseen page details.';

  if (!pageContext) {
    return `${base}\n\nNo proxied page is currently loaded in the viewport.`;
  }

  const lines = [
    base,
    '',
    'Currently loaded proxied page context:',
    pageContext.title ? `Title: ${pageContext.title}` : '',
    pageContext.url ? `URL: ${pageContext.url}` : '',
    pageContext.excerpt ? `Extracted text excerpt:\n${pageContext.excerpt}` : '',
  ].filter(Boolean);

  return lines.join('\n');
}

function mapGeminiError(err: unknown): { status: number; code: string; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const lower = rawMessage.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('403')) {
    return {
      status: 403,
      code: 'INVALID_API_KEY',
      message: 'The configured GEMINI_API_KEY was rejected. Verify it in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Gemini API rate limit or quota reached. Wait a moment and try again.',
    };
  }
  if (lower.includes('400') || lower.includes('invalid_argument')) {
    return {
      status: 400,
      code: 'BAD_REQUEST',
      message: 'The AI request could not be processed with the provided input.',
    };
  }

  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    message: 'Unable to reach the Gemini AI service right now. Please try again.',
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error: 'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const messages = sanitizeMessages(body.messages);
    if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
      res.status(400).json({
        error: 'Please enter a non-empty message for the AI assistant.',
        code: 'INVALID_INPUT',
      });
      return;
    }

    const pageContext = sanitizePageContext(body.pageContext);
    const systemInstruction = buildSystemInstruction(pageContext);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    try {
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: messages.map((msg) => ({
          role: msg.role,
          parts: [{ text: msg.text }],
        })),
        config: {
          systemInstruction,
        },
      });

      const reply = (response.text || '').trim();
      if (!reply) {
        res.status(502).json({
          error: 'The AI returned an empty response. Try rephrasing your prompt.',
          code: 'EMPTY_RESPONSE',
        });
        return;
      }

      res.json({
        reply,
        model: MODEL_NAME,
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({
        error: mapped.message,
        code: mapped.code,
      });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
  });

  if (!IS_PRODUCTION) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Production bundle not found. Run npm run build first.');
      }
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      err && typeof err === 'object' && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;
    res.status(status).json({
      error: status === 400 ? 'Malformed request payload.' : 'Internal server error.',
      code: 'SERVER_ERROR',
    });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Relay Web Proxy listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
