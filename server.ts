import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const STRICT_SYSTEM_INSTRUCTION = `You are a strictly grounded Supply Chain Operations Center (SOC) advisor for a single regional retailer in Indore.
CRITICAL ANTI-HALLUCINATION RULES:
1. NEVER invent suppliers, cities, warehouses, shops, product names, order IDs, quotes, or historical events.
2. ONLY reference entities present in the provided state:
   - Locations: Indore Warehouse, Rau shop, Vijay Nagar shop
   - Product: USB-C cable · 1 m
   - Primary Supplier: Central Cable Supply (PO-461, PO-462)
   - Backup Quotes: Q-17 (Indore Warehouse Transfer, ₹20/unit) and Q-22 (Palasia Electrical Wholesale Backup Supplier, ₹40/unit + ₹150 priority dispatch fee)
   - Pickup Orders: PU-214, PU-215, PU-216, PU-217, PU-218, PU-219
3. Only draft Customer Comms SMS messages for orders that ACTUALLY have a shortfall or delay in the current simulation state (or remain delayed under the recommended plan).
4. Return PLAIN FORMATTED TERMINAL TEXT (no JSON, no markdown code fences) using exactly these three section headers:
[RISK ASSESSMENT]
[RECOMMENDED ACTION]
[CUSTOMER COMMS DRAFT]`;

interface AnalyzePayload {
  prompt?: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/ai/analyze', async (req, res) => {
    const body = req.body as AnalyzePayload | undefined;
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';

    if (!prompt) {
      res.status(400).json({ error: 'Missing grounded simulation prompt.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        configured: false,
        error:
          'GEMINI_API_KEY is not configured in Settings > Secrets. Showing deterministic rule-based fallback.',
      });
      return;
    }

    try {
      let model = 'gemini-3.5-flash-lite';
      let response;
      try {
        response = await ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: prompt,
          config: {
            systemInstruction: STRICT_SYSTEM_INSTRUCTION,
          },
        });
      } catch {
        model = 'gemini-4-hydrogen';
        response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction: STRICT_SYSTEM_INSTRUCTION,
          },
        });
      }

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      res.json({
        source: 'GEMINI',
        model,
        text,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Upstream Gemini API request failed.';
      res.status(502).json({ error: message });
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isDevLifecycle = process.env.npm_lifecycle_event === 'dev';
  const serveBuiltDist =
    process.env.NODE_ENV === 'production' ||
    (!isDevLifecycle && fs.existsSync(distDir));

  if (serveBuiltDist) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Save the Orders server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
