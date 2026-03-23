import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import { Upload, File, CheckCircle, RefreshCcw, Download } from 'lucide-react';

const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB chunks

function App() {
  const [file, setFile] = useState(null);
  const [jobId, setJobId] = useState(null);
  const [status, setStatus] = useState('idle'); // idle, uploading, queued, processing, completed
  const [uploadProgress, setUploadProgress] = useState(0);
  const [downloadProgress, setDownloadProgress] = useState(0);
  
  const socketRef = useRef(null);

  useEffect(() => {
    // Connect to notification service
    socketRef.current = io('http://localhost:3003');
    
    socketRef.current.on('job_event', (data) => {
      // console.log("Received WS event:", data);
      if (jobId && data.jobId === jobId) {
        if (data.type === 'upload_progress') {
          setUploadProgress(data.progress);
        } else if (data.type === 'status') {
          setStatus(data.status);
        }
      }
    });

    return () => socketRef.current.disconnect();
  }, [jobId]);

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      setFile(e.target.files[0]);
      setStatus('idle');
      setUploadProgress(0);
      setDownloadProgress(0);
      setJobId(null);
    }
  };

  const handleUpload = async () => {
    if (!file) return;

    try {
      setStatus('uploading');
      setUploadProgress(0);
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
      
      // Init upload
      const initRes = await axios.post('http://localhost:3000/api/upload/init', {
        filename: file.name,
        totalChunks,
        fileSize: file.size
      });
      
      const newJobId = initRes.data.jobId;
      setJobId(newJobId);

      // Upload chunks sequentially
      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, file.size);
        const chunk = file.slice(start, end);

        const formData = new FormData();
        formData.append('jobId', newJobId);
        formData.append('chunkIndex', i.toString());
        formData.append('chunk', chunk, 'chunk');

        await axios.post('http://localhost:3000/api/upload/chunk', formData, {
          headers: { 'Content-Type': 'multipart/form-data' } 
        });
      }
    } catch (error) {
      console.error('Upload failed', error);
      setStatus('error');
    }
  };

  const handleDownload = async () => {
    if (!jobId) return;
    try {
      const metaRes = await axios.get(`http://localhost:3000/api/upload/download/${jobId}/metadata`);
      const { totalChunks, filename } = metaRes.data;

      let blobParts = [];
      for (let i = 0; i < totalChunks; i++) {
        const res = await axios.get(`http://localhost:3000/api/upload/download/${jobId}/chunk/${i}`, {
          responseType: 'blob'
        });
        blobParts.push(res.data);
        setDownloadProgress(Math.round(((i + 1) / totalChunks) * 100));
      }

      const fileBlob = new Blob(blobParts);
      const url = window.URL.createObjectURL(fileBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `reconstructed-${filename}`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Download failed", error);
    }
  }

  return (
    <div className="min-h-screen bg-slate-900 text-white flex flex-col items-center justify-center p-8">
      <div className="max-w-xl w-full bg-slate-800 p-8 rounded-2xl shadow-2xl border border-slate-700">
        <h1 className="text-3xl font-bold bg-clip-text text-transparent w-max mx-auto mb-8 bg-gradient-to-r from-blue-400 to-emerald-400">
          Large File Upload System
        </h1>

        <div className="border-2 border-dashed border-slate-600 rounded-xl p-8 text-center hover:bg-slate-700/50 transition-colors cursor-pointer group relative">
          <input 
            type="file" 
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            onChange={handleFileChange}
          />
          <Upload className="w-12 h-12 text-slate-400 mx-auto mb-4 group-hover:text-blue-400 transition-colors" />
          <p className="text-lg font-medium text-slate-300">
            {file ? file.name : "Click or drag & drop a large file here"}
          </p>
          {file && <p className="text-sm text-slate-500 mt-2">{(file.size / (1024*1024)).toFixed(2)} MB</p>}
        </div>

        {file && status === 'idle' && (
          <button 
            onClick={handleUpload}
            className="w-full mt-6 py-3 px-4 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg shadow-lg shadow-blue-500/30 transition-all flex items-center justify-center gap-2"
          >
            Start Upload <Upload className="w-5 h-5" />
          </button>
        )}

        {status !== 'idle' && status !== 'error' && (
          <div className="mt-8 space-y-6">
            <div className="bg-slate-900 rounded-xl p-4 border border-slate-700">
              <div className="flex justify-between text-sm mb-2 font-medium">
                <span className="text-slate-400">Processing Status</span>
                <span className="text-blue-400 capitalize">{status}</span>
              </div>
              
              {status === 'uploading' && (
                <div className="space-y-2">
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div 
                        className="h-full bg-blue-500 transition-all duration-300"
                        style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                  <p className="text-xs text-right text-slate-500">{uploadProgress}% Uploaded</p>
                </div>
              )}
              
              {status === 'queued' && (
                <div className="flex items-center gap-3 text-yellow-400">
                  <RefreshCcw className="w-5 h-5 animate-spin" />
                  <p>Waiting in RabbitMQ Queue...</p>
                </div>
              )}

              {status === 'processing' && (
                <div className="flex items-center gap-3 text-emerald-400">
                  <RefreshCcw className="w-5 h-5 animate-spin" />
                  <p>Worker is merging chunks...</p>
                </div>
              )}

              {status === 'completed' && (
                <div className="flex items-center gap-3 text-emerald-400 bg-emerald-400/10 p-3 rounded-lg">
                  <CheckCircle className="w-5 h-5" />
                  <p>Processing completed successfully!</p>
                </div>
              )}
            </div>

            {status === 'completed' && (
              <div className="space-y-4">
                 <button 
                    onClick={handleDownload}
                    className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg shadow-lg shadow-emerald-500/30 transition-all flex items-center justify-center gap-2"
                  >
                    <Download className="w-5 h-5" /> Test Chunked Download
                  </button>
                  {downloadProgress > 0 && <p className="text-center text-xs text-slate-400">Downloading chunks: {downloadProgress}%</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
