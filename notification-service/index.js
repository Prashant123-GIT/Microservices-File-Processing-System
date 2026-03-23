const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { createClient } = require('redis');
const cors = require('cors');

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*", 
        methods: ["GET", "POST"]
    }
});

async function init() {
    let retries = 5;
    let subscriber;
    while (retries > 0) {
        try {
            subscriber = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
            await subscriber.connect();
            console.log('Connected to Redis in notification-service');
            break;
        } catch (error) {
            console.error(`Failed to connect to Redis, retrying in 5s... (${retries} retries left)`);
            retries -= 1;
            await new Promise(resolve => setTimeout(resolve, 5000));
            if (retries === 0) throw error;
        }
    }

    // Subscribe to notifications channel
    await subscriber.subscribe('notifications', (message) => {
        const data = JSON.parse(message);
        // console.log('Broadcasting event:', data);
        io.emit('job_event', data); 
    });

    io.on('connection', (socket) => {
        console.log('Client connected:', socket.id);
        socket.on('disconnect', () => {
             console.log('Client disconnected:', socket.id);
        });
    });

    server.listen(3003, () => {
        console.log('Notification service running on port 3003');
    });
}

init().catch(err => {
    console.error('Notification service initialization failed', err);
    process.exit(1);
});
