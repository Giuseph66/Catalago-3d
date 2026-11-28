import express from 'express';
import {
    getFilaments,
    createFilament,
    updateFilament,
    deleteFilament,
    getFilamentByTag,
    linkFilamentTag,
    unlinkFilamentTag
} from '../controllers/filamentController.js';
import { authenticateToken } from '../middleware/auth.js';

const router = express.Router();

router.get('/', authenticateToken, getFilaments);
router.post('/', authenticateToken, createFilament);

// Etiquetas NFC (OpenSpool / SpoolLink)
router.get('/tags/:uid', authenticateToken, getFilamentByTag);
router.post('/:id/tags', authenticateToken, linkFilamentTag);
router.delete('/:id/tags/:uid', authenticateToken, unlinkFilamentTag);

router.put('/:id', authenticateToken, updateFilament);
router.delete('/:id', authenticateToken, deleteFilament);

export default router;
