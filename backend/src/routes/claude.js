import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { claudeTokenInfo, setClaudeToken, clearClaudeToken, setClaudeModel } from '../services/market/claudeAuth.js';
import { testClaude } from '../services/market/claudeStudio.js';

// Conexão do Claude (Configurações → Claude). Tudo só para admin; o token nunca volta inteiro.
const router = express.Router();

router.get('/status', authenticateToken, (req, res) => res.json(claudeTokenInfo()));

router.put('/token', authenticateToken, (req, res) => {
  try {
    setClaudeToken(req.body?.token);
    res.json(claudeTokenInfo());
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.delete('/token', authenticateToken, (req, res) => {
  clearClaudeToken();
  res.json(claudeTokenInfo());
});

router.put('/model', authenticateToken, (req, res) => {
  try {
    setClaudeModel(req.body?.modelo);
    res.json(claudeTokenInfo());
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.post('/test', authenticateToken, async (req, res) => {
  res.json(await testClaude());
});

export default router;
