import express from 'express';
import { authenticateToken, authenticateMedia } from '../middleware/auth.js';
import upload from '../config/upload.js';
import {
  listPosts,
  listCandidates,
  createFromJob,
  getPost,
  updatePost,
  approvePost,
  uploadPhoto,
  capturePhoto,
  deletePhoto,
  attachToProduct,
  deletePost,
  streamTimelapse,
  getCover,
  createManual,
  addTimelapseMedia,
  startAi,
  getAi,
  getProductDraft,
  createProductFromPostHandler,
} from '../controllers/marketController.js';

const router = express.Router();

router.get('/', authenticateToken, listPosts);
router.get('/candidates', authenticateToken, listCandidates);
router.post('/', authenticateToken, createFromJob);
router.post('/manual', authenticateToken, createManual);
router.get('/:id', authenticateToken, getPost);
router.put('/:id', authenticateToken, updatePost);
router.delete('/:id', authenticateToken, deletePost);
router.post('/:id/approve', authenticateToken, approvePost);
router.post('/:id/photos', authenticateToken, upload.single('file'), uploadPhoto);
router.post('/:id/photos/camera', authenticateToken, capturePhoto);
router.delete('/:id/photos', authenticateToken, deletePhoto);
router.post('/:id/attach-to-product', authenticateToken, attachToProduct);
router.post('/:id/media/timelapse', authenticateToken, addTimelapseMedia);
router.post('/:id/ai', authenticateToken, startAi);
router.get('/:id/ai', authenticateToken, getAi);
router.get('/:id/product-draft', authenticateToken, getProductDraft);
router.post('/:id/create-product', authenticateToken, createProductFromPostHandler);

// Usadas direto em <video>/<img>: aceitam o token de mídia na query
router.get('/:id/timelapse', authenticateMedia, streamTimelapse);
router.get('/:id/cover', authenticateMedia, getCover);

export default router;
