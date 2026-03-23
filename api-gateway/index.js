const express = require('express');
const cors = require('cors');
const proxy = require('express-http-proxy');

const app = express();
app.use(cors());

app.use('/api/upload', proxy(process.env.UPLOAD_SERVICE_URL || 'http://localhost:3001', {
    limit: '50mb'
}));

const PORT = 3000;
app.listen(PORT, () => {
    console.log(`API Gateway listening on port ${PORT}`);
});
