import express from 'express';
import { authenticateToken, authenticateMedia } from '../middleware/auth.js';
import {
  getMediaToken,
  getStatus,
  getInfo,
  getFiles,
  getFileMetadata,
  getHistory,
  getConsole,
  getThumbnail,
  getCameraSnapshot,
  postCameraWake,
  getToolpath,
  postAction,
} from '../controllers/printerController.js';

const router = express.Router();

router.get('/media-token', authenticateToken, getMediaToken);
router.get('/status', authenticateToken, getStatus);
router.get('/info', authenticateToken, getInfo);
router.get('/files', authenticateToken, getFiles);
router.get('/files/metadata', authenticateToken, getFileMetadata);
router.get('/history', authenticateToken, getHistory);
router.get('/console', authenticateToken, getConsole);
router.get('/toolpath', authenticateToken, getToolpath);
router.post('/camera/wake', authenticateToken, postCameraWake);
router.post('/action', authenticateToken, postAction);

// Usadas direto em <img>: aceitam o token de mídia na query
router.get('/thumb', authenticateMedia, getThumbnail);
router.get('/camera.jpg', authenticateMedia, getCameraSnapshot);

export default router;
