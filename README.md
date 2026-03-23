# File Processing System

Microservices-based file processing system supporting large file uploads, asynchronous processing, dynamic merging, real-time WebSocket updates, and Docker Compose CI/CD deployment.

## Architecture

- **Frontend:** React application built with Vite and TailwindCSS. Uses browser APIs to slice large files into chunks and uploads them dynamically. Reconstructs downloaded chunks into original files via Blob APIs. Connects to the Notification Service via socket.io for real-time progress.
- **API Gateway:** Entry point for frontend upload proxying requests. Node.js/Express.
- **Upload Service:** Express app using Multer to receive and save file chunks directly to local storage (`shared-storage`). Publishes a completion event to RabbitMQ when all chunks arrive. Uses Redis for storing chunk metadata and emitting HTTP/WebSocket alerts.
- **Worker Service:** Consumes `file_processing_queue` tasks from RabbitMQ, streams/merges chunks into a unified file into `shared-storage/completed`, and updates its processing status in Redis.
- **Notification Service:** Socket.io server mapped to Redis Pub/Sub channels to broadcast chunk uploading progress and worker status across clients instantly.

## Prerequisite
- Node.js v18+
- Docker & Docker Compose
- RabbitMQ & Redis (Provided via Compose file)

## Getting Started

1. **Deploy Full Application**
```bash
docker-compose --build up -d
```
2. Navigate to `http://localhost:80` for the Web App UI.
3. Test uploading a large file (>50MB).

## CI/CD Pipeline
- Included `.github/workflows/deploy.yml` triggers on Git Push to `main`.
- Must set up a **self-hosted GitHub runner** in the target server.
- Automatically tears down, rebuilding Docker networks/images cleanly.
