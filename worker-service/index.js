const amqp = require('amqplib');
const { createClient } = require('redis');
const fs = require('fs');
const path = require('path');

const UPLOAD_DIR = path.join(__dirname, '../shared-storage/uploads');
const COMPLETED_DIR = path.join(__dirname, '../shared-storage/completed');

async function init() {
    let retries = 5;
    let channel;
    let redisClient;
    
    while (retries > 0) {
        try {
            redisClient = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
            await redisClient.connect();

            const rabbitConn = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://user:password@localhost:5672');
            channel = await rabbitConn.createChannel();
            await channel.assertQueue('file_processing_queue', { durable: true });
            
            console.log('Connected to RabbitMQ and Redis in worker-service');
            break;
        } catch (error) {
            console.error(`Worker failed to connect to services, retrying in 5s... (${retries} retries left)`);
            retries -= 1;
            await new Promise(resolve => setTimeout(resolve, 5000));
            if (retries === 0) throw error;
        }
    }

    if (!fs.existsSync(COMPLETED_DIR)) fs.mkdirSync(COMPLETED_DIR, { recursive: true });

    console.log('Worker listening for jobs...');
    
    channel.consume('file_processing_queue', async (msg) => {
        if (msg !== null) {
            try {
                const jobData = JSON.parse(msg.content.toString());
                const { jobId, totalChunks, filename } = jobData;

                console.log(`Processing job ${jobId}`);
                
                await redisClient.hSet(`job:${jobId}`, 'status', 'processing');
                await redisClient.publish('notifications', JSON.stringify({
                    jobId, type: 'status', status: 'processing'
                }));

                // Simulate heavy processing delay
                await new Promise(resolve => setTimeout(resolve, 2000));

                const finalFilePath = path.join(COMPLETED_DIR, `${jobId}-${filename}`);
                if (fs.existsSync(finalFilePath)) {
                    fs.unlinkSync(finalFilePath);
                }

                for(let i = 0; i < totalChunks; i++) {
                    const chunkPath = path.join(UPLOAD_DIR, jobId, i.toString());
                    const data = fs.readFileSync(chunkPath);
                    fs.appendFileSync(finalFilePath, data);
                }
                
                await redisClient.hSet(`job:${jobId}`, 'status', 'completed');
                await redisClient.publish('notifications', JSON.stringify({
                    jobId, type: 'status', status: 'completed'
                }));
                
                console.log(`Job ${jobId} completed`);
                channel.ack(msg);
                
            } catch (e) {
                console.error("Worker Error:", e);
                // Can reject msg later for DLQ
                channel.nack(msg, false, false);
            }
        }
    });
}

init().catch(err => {
    console.error('Worker initialization failed', err);
    process.exit(1);
});
