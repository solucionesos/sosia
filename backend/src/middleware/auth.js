import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { pool } from '../db/pool.js';

export function signToken(tenant) {
  return jwt.sign(
    {
      sub: tenant.id,
      username: tenant.username,
      role: tenant.role,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

export async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      return res.status(401).json({
        success: false,
        message: '⚠️ Acceso denegado: Inicia sesión en el portal de Soluciones Open Source.',
      });
    }

    const payload = jwt.verify(token, config.jwtSecret);
    const { rows } = await pool.query('SELECT * FROM tenants WHERE id = $1 LIMIT 1', [
      payload.sub,
    ]);
    const tenant = rows[0];

    if (!tenant) {
      return res.status(401).json({
        success: false,
        message: '⚠️ Acceso denegado: Usuario no registrado.',
      });
    }

    if (!tenant.active) {
      return res.status(403).json({
        success: false,
        message:
          '⚠️ Tu cuenta se encuentra inactiva. Contacta a Soporte de Soluciones Open Source (+57 305 316 2229).',
      });
    }

    req.tenant = tenant;
    return next();
  } catch {
    return res.status(401).json({
      success: false,
      message: '⚠️ Credenciales de sesión inválidas o expiradas. Por favor vuelve a iniciar sesión.',
    });
  }
}

export function requireAdmin(req, res, next) {
  if (!req.tenant || req.tenant.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Acceso restringido a administradores.',
    });
  }
  return next();
}
