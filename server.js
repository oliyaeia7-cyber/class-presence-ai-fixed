const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Serve static files from public directory
app.use(express.static(path.join(__dirname, 'public')));

// In-memory store for active students (resets on server restart)
let activeStudents = new Map();

io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);
  
  // Send current student list immediately to new client (especially useful for teachers)
  socket.emit('students-update', Array.from(activeStudents.values()));

  // Student joins with their name
  socket.on('student-join', (data) => {
    const { name } = data;
    if (!name || typeof name !== 'string') return;

    const trimmedName = name.trim();
    if (!trimmedName) return;

    if (!activeStudents.has(trimmedName)) {
      activeStudents.set(trimmedName, {
        name: trimmedName,
        status: 'present',
        lastUpdate: new Date(),
        absentSince: null,
        alarmed: false
      });
      console.log(`Student joined: ${trimmedName}`);
    } else {
      // Update existing
      const existing = activeStudents.get(trimmedName);
      existing.lastUpdate = new Date();
      if (existing.status === 'absent') {
        existing.absentSince = existing.absentSince || new Date();
      }
    }

    // Broadcast updated list to everyone (especially teachers)
    io.emit('students-update', Array.from(activeStudents.values()));
  });

  // Student sends status update
  socket.on('status-update', (data) => {
    const { name, status, absentDuration } = data;
    if (!name || !activeStudents.has(name)) return;

    const student = activeStudents.get(name);
    student.status = status;
    student.lastUpdate = new Date();

    if (status === 'absent') {
      if (!student.absentSince) {
        student.absentSince = new Date(Date.now() - (absentDuration || 0));
      }
      student.alarmed = (absentDuration || 0) >= 300000; // 5 minutes
    } else {
      student.absentSince = null;
      student.alarmed = false;
    }

    io.emit('students-update', Array.from(activeStudents.values()));
  });

  // Student triggers alarm explicitly
  socket.on('trigger-alarm', (data) => {
    const { name } = data;
    if (!name || !activeStudents.has(name)) return;

    const student = activeStudents.get(name);
    student.status = 'absent';
    student.alarmed = true;
    if (!student.absentSince) student.absentSince = new Date();

    console.log(`ALARM triggered for: ${name}`);
    io.emit('students-update', Array.from(activeStudents.values()));
    io.emit('alarm-triggered', { 
      name, 
      message: `${name} has been absent from camera for over 5 minutes!`,
      timestamp: new Date()
    });
  });

  // Teacher can acknowledge/reset alert
  socket.on('acknowledge-alert', (data) => {
    const { name } = data;
    if (!name || !activeStudents.has(name)) return;

    const student = activeStudents.get(name);
    student.alarmed = false;
    // Keep absent status until they become present again

    io.emit('students-update', Array.from(activeStudents.values()));
  });

  // Handle disconnect
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    // Note: We keep students in list even if disconnected (they can rejoin)
    // In production you might want cleanup after timeout
  });
});


// Explicit root route for Render
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Health check for Render
app.get('/health', (req, res) => {
  res.json({ status: 'ok', students: activeStudents.size });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 EduPresence server running on port ${PORT}`);
  console.log(`   Open http://localhost:${PORT} to use the app`);
});