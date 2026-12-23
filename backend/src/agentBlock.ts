/**
 * Refuses API requests from AI agents, AI crawlers and automated browsers that identify themselves.
 * AI browsers that report themselves as ordinary Chrome are handled in the website (frontend agentGuard.ts).
 * Requests from this machine itself (local development and tests) are let through. AI_AGENT_BLOCK=off turns it off.
 */
import type { RequestHandler } from "express";

const agents =
  /comet|perplexity|chatgpt|openai|\batlas\b|gptbot|oai-searchbot|claude|anthropic|genspark|fellou|\bmanus\b|browser-?use|skyvern|bytespider|ccbot|amazonbot|applebot-extended|meta-externalagent|cohere-ai|mistralai|duckassistbot|youbot|diffbot|headlesschrome|phantomjs|puppeteer|playwright|selenium/i;
const loopback = (ip?: string) => !!ip && (ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127."));

export const blockAgents: RequestHandler = (req, res, next) => {
  if (process.env.AI_AGENT_BLOCK === "off" || loopback(req.ip)) return next();
  if (agents.test(req.get("User-Agent") ?? "") || agents.test(req.get("Sec-CH-UA") ?? "")) {
    res.status(403).json({ success: false, message: "AI assistant browsers and automated browsers cannot open this assessment." });
    return;
  }
  next();
};
