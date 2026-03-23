const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const amqp = require('amqplib');
const { createClient } = require('redis');

const app = express();
app.use(cors());
app.use(express.json());

const UPLOAD_DIR = path.join(__dirname, '../shared-storage/uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.memoryStorage();
const upload = multer({ storage });

let redisClient;
let amqpChannel;

async function connectServices() {
    let retries = 5;
    while (retries > 0) {
        try {
            redisClient = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
            await redisClient.connect();

            const rabbitConn = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://user:password@localhost:5672');
            amqpChannel = await rabbitConn.createChannel();
            await amqpChannel.assertQueue('file_processing_queue', { durable: true });

            console.log('Connected to RabbitMQ and Redis');
            break;
        } catch (error) {
            console.error(`Failed to connect to services, retrying in 5s... (${retries} retries left)`);
            retries -= 1;
            await new Promise(resolve => setTimeout(resolve, 5000));
            if (retries === 0) throw error;
        }
    }
}

connectServices().then(() => {
    app.listen(3001, () => console.log('Upload service on 3001'));
}).catch(err => {
    console.error('Service initialization failed', err);
    process.exit(1);
});

app.post('/init', async (req, res) => {
    const { filename, totalChunks, fileSize } = req.body;
    const jobId = Date.now().toString() + '-' + Math.round(Math.random() * 1000);

    await redisClient.hSet(`job:${jobId}`, {
        filename,
        totalChunks: totalChunks.toString(),
        uploadedChunks: '0',
        fileSize: fileSize.toString(),
        status: 'uploading'
    });

    const jobDir = path.join(UPLOAD_DIR, jobId);
    if (!fs.existsSync(jobDir)) fs.mkdirSync(jobDir, { recursive: true });

    res.json({ jobId });
});

app.post('/chunk', upload.single('chunk'), async (req, res) => {
    try {
        const { jobId, chunkIndex } = req.body;
        const chunkBuffer = req.file.buffer;

        const jobPath = path.join(UPLOAD_DIR, jobId);
        if (!fs.existsSync(jobPath)) fs.mkdirSync(jobPath, { recursive: true });

        const chunkPath = path.join(jobPath, chunkIndex);

        fs.writeFileSync(chunkPath, chunkBuffer);

        const uploadedCount = await redisClient.hIncrBy(`job:${jobId}`, 'uploadedChunks', 1);
        const jobData = await redisClient.hGetAll(`job:${jobId}`);

        await redisClient.publish('notifications', JSON.stringify({
            jobId,
            type: 'upload_progress',
            progress: Math.round((uploadedCount / parseInt(jobData.totalChunks)) * 100)
        }));

        if (uploadedCount === parseInt(jobData.totalChunks)) {
            await redisClient.hSet(`job:${jobId}`, 'status', 'queued');

            amqpChannel.sendToQueue('file_processing_queue', Buffer.from(JSON.stringify({
                jobId,
                filename: jobData.filename,
                totalChunks: jobData.totalChunks
            })), { persistent: true });

            await redisClient.publish('notifications', JSON.stringify({
                jobId, type: 'status', status: 'queued'
            }));
        }

        res.json({ success: true, chunkIndex });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: e.message });
    }
});

// Download metadata and chunks
app.get('/download/:jobId/metadata', async (req, res) => {
    const { jobId } = req.params;
    const jobData = await redisClient.hGetAll(`job:${jobId}`);
    if (!jobData || !jobData.filename) return res.status(404).json({ error: 'Not found' });

    res.json({
        filename: jobData.filename,
        totalChunks: parseInt(jobData.totalChunks),
        fileSize: parseInt(jobData.fileSize),
        status: jobData.status
    });
});

app.get('/download/:jobId/chunk/:index', (req, res) => {
    const { jobId, index } = req.params;
    const chunkPath = path.join(UPLOAD_DIR, jobId, index);

    if (fs.existsSync(chunkPath)) {
        res.sendFile(chunkPath);
    } else {
        res.status(404).json({ error: 'Chunk not found' });
    }
});


