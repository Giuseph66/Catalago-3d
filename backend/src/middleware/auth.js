import jwt from 'jsonwebtoken';

export const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  console.log('🔒 Backend Auth: Verificando token...', {
    hasAuthHeader: !!authHeader,
    hasToken: !!token,
    path: req.path
  });

  if (!token) {
    console.log('❌ Backend Auth: Token não fornecido');
    return res.status(401).json({ error: 'Token de acesso requerido' });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      console.log('❌ Backend Auth: Token inválido ou expirado:', err.message);
      return res.status(403).json({ error: 'Token inválido ou expirado' });
    }
    // Token de mídia (?mt=) só abre imagens/vídeos, nunca as rotas da API
    if (user.scope === 'media') {
      return res.status(403).json({ error: 'Token de mídia não serve para esta rota' });
    }
    console.log('✅ Backend Auth: Token válido, usuário:', user);
    req.user = user;
    next();
  });
};


// <img> e <video> não mandam header Authorization: imagens/vídeos do painel usam um token
// curto de escopo "media" na query (?mt=). Ele não serve para nenhuma outra rota.
export const MEDIA_TOKEN_TTL = '12h';

export const signMediaToken = (user) =>
  jwt.sign({ scope: 'media', id: user?.id }, process.env.JWT_SECRET, { expiresIn: MEDIA_TOKEN_TTL });

export const authenticateMedia = (req, res, next) => {
  const header = req.headers['authorization']?.split(' ')[1];
  const token = header || req.query.mt;
  if (!token) return res.status(401).json({ error: 'Token de acesso requerido' });
  jwt.verify(token, process.env.JWT_SECRET, (err, payload) => {
    if (err) return res.status(403).json({ error: 'Token inválido ou expirado' });
    if (!header && payload.scope !== 'media') return res.status(403).json({ error: 'Token sem escopo de mídia' });
    req.user = payload;
    next();
  });
};

// Rotas públicas que mostram mais coisas para o admin logado (ex.: rascunhos)
export const optionalAuth = (req, res, next) => {
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return next();
  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (!err) req.user = user;
    next();
  });
};
