import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { connectMongo } from './db/mongo.js';
import { restoreFromMongo, syncShipmentToMongo, deleteShipmentFromMongo, syncAllCustomersToMongo, syncAllVendorsToMongo, syncAllItemsToMongo } from './services/mongoSync.js';
import { tariffRouter } from './routes/tariff.js';
import { itemsRouter } from './routes/items.js';
import { customersRouter } from './routes/customers.js';
import { vendorsRouter } from './routes/vendors.js';
import { shipmentsRouter } from './routes/shipments.js';
import { requirementsRouter } from './routes/requirements.js';
import { allocationsRouter } from './routes/allocations.js';
import { traceabilityRouter } from './routes/traceability.js';
import { documentsRouter } from './routes/documents.js';
import { quotationSimulatorRouter } from './routes/quotationSimulator.js';
import { ingestRouter } from './routes/ingest.js';
import { exportRouter } from './routes/export.js';
import { authRouter } from './routes/auth.js';
dotenv.config();
const app = express();
const PORT = process.env.PORT || 8000;
// Middleware
app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['*'],
    credentials: true,
}));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
// Health check
app.get('/', (req, res) => {
    res.json({
        status: 'ONLINE',
        service: 'A3 Express Logistics & Customs Tariff Digitizer API',
        version: '2.0.0 (Node.js Express + TypeScript)',
        timestamp: new Date().toISOString(),
    });
});
// Mount Routes matching frontend API_BASE: /api/v1/...
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/tariff', tariffRouter);
app.use('/api/v1/items', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        res.on('finish', () => { if (res.statusCode < 400)
            void syncAllItemsToMongo(); });
    }
    next();
}, itemsRouter);
app.use('/api/v1/customers', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        res.on('finish', () => { if (res.statusCode < 400)
            void syncAllCustomersToMongo(); });
    }
    next();
}, customersRouter);
app.use('/api/v1/vendors', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        res.on('finish', () => { if (res.statusCode < 400)
            void syncAllVendorsToMongo(); });
    }
    next();
}, vendorsRouter);
// Auto-sync any shipment mutation (requirements, allocations, proforma, payments, products, actuals) to MongoDB Atlas
app.use('/api/v1/shipments/:id', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        const shipmentId = parseInt(req.params.id, 10);
        if (shipmentId > 0) {
            res.on('finish', () => {
                if (res.statusCode < 400) {
                    if (req.method === 'DELETE' && req.originalUrl.replace(/\/$/, '').endsWith(`/shipments/${shipmentId}`)) {
                        void deleteShipmentFromMongo(shipmentId);
                    }
                    else {
                        void syncShipmentToMongo(shipmentId);
                    }
                }
            });
        }
    }
    next();
});
app.use('/api/v1/shipments', shipmentsRouter);
app.use('/api/v1/shipments', requirementsRouter);
app.use('/api/v1/shipments', allocationsRouter);
app.use('/api/v1/ingest', ingestRouter);
app.use('/api/v1/export', exportRouter);
app.use('/api/v1', traceabilityRouter);
app.use('/api/v1', documentsRouter);
app.use('/api/v1/quotation-simulator', quotationSimulatorRouter);
// Start server (skip listen on Vercel serverless)
if (!process.env.VERCEL) {
    app.listen(PORT, async () => {
        console.log(`====================================================`);
        console.log(`🚀 A3 Cargo Node.js API Server running on port ${PORT}`);
        console.log(`📍 Local API URL: http://localhost:${PORT}`);
        console.log(`====================================================`);
        // Connect to MongoDB Atlas and hydrate local SQLite with cloud shipments
        connectMongo()
            .then(async (mdb) => {
            if (mdb) {
                await restoreFromMongo();
            }
        })
            .catch((err) => {
            console.warn('[MongoDB Atlas Notice] Running in local SQLite mode:', err.message);
        });
    });
}
export default app;
