// Same-origin Socket.IO. When opened via ngrok, origin will be your ngrok URL.
const socket = io();

// --- State ---
let roomId = null;
let pc = null;
let localStream = null;
let remoteStream = null;

// Buffer ICE candidates that arrive before remoteDescription is set
let pendingRemoteCandidates = [];

// --- DOM ---
const localVideo   = document.getElementById('localVideo');
const remoteVideo  = document.getElementById('remoteVideo');
const joinBtn      = document.getElementById('joinBtn');
const startCallBtn = document.getElementById('startCallBtn');
// If you don't have a leave button, you can ignore it or add the null-guard below:
const endCallBtn   = document.getElementById('endCallBtn') || document.getElementById('leaveBtn');
const chatInput    = document.getElementById('chatInput');
const sendChatBtn  = document.getElementById('sendChatBtn');
const chatBox      = document.getElementById('chatBox');

function appendMessage(msg) {
  const p = document.createElement('p');
  p.textContent = msg;
  chatBox.appendChild(p);
  chatBox.scrollTop = chatBox.scrollHeight;
}

// --- WebRTC config ---
const pcConfig = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

// Create once per call
function createPeer() {
  if (pc) return;
  pc = new RTCPeerConnection(pcConfig);

  pc.onicecandidate = (e) => {
    if (e.candidate && roomId) {
      socket.emit('ice-candidate', { roomId, candidate: e.candidate });
    }
  };

  pc.ontrack = (e) => {
    if (!remoteStream) {
      remoteStream = new MediaStream();
      remoteVideo.srcObject = remoteStream;
    }
    e.streams[0].getTracks().forEach((t) => remoteStream.addTrack(t));
  };
}

// Add tracks only if not already added
function addLocalTracksIfNeeded() {
  if (!pc || !localStream) return;
  localStream.getTracks().forEach((track) => {
    const already = pc.getSenders().some((s) => s.track === track);
    if (!already) pc.addTrack(track, localStream);
  });
}

async function ensureLocalStream() {
  if (localStream) return;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    localVideo.srcObject = localStream;
  } catch (err) {
    console.error('getUserMedia failed:', err);
    if (err.name === 'NotAllowedError') alert('Please allow camera/mic permissions.');
    throw err;
  }
}

// --- UI handlers ---
joinBtn.onclick = async () => {
  roomId = document.getElementById('roomInput').value.trim();
  if (!roomId) return alert('Enter a room ID');

  await ensureLocalStream();
  createPeer();
  addLocalTracksIfNeeded();

  socket.emit('join-room', roomId);
  console.log('Joined room:', roomId);
  appendMessage(`— Joined ${roomId} —`);
};

startCallBtn.onclick = async () => {
  if (!roomId) return alert('Join a room first');
  await ensureLocalStream();
  createPeer();
  addLocalTracksIfNeeded();

  // Create and send offer
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('offer', { roomId, offer: pc.localDescription });
  } catch (e) {
    console.error('createOffer error:', e);
  }
};

if (endCallBtn) {
  endCallBtn.onclick = () => {
    if (roomId) socket.emit('leave-room', roomId);
    if (pc) { pc.close(); pc = null; }
    if (remoteStream) {
      remoteStream.getTracks().forEach((t) => t.stop());
      remoteStream = null;
    }
    // (Keep your own cleanup style for local stream/UI as you prefer)
    appendMessage('— Call ended —');
  };
}

// --- Chat (optional; keep your UI as-is) ---
if (sendChatBtn && chatInput) {
  sendChatBtn.onclick = () => {
    const message = chatInput.value.trim();
    if (!roomId) return alert('Join a room first');
    if (!message) return;
    socket.emit('private-message', { roomId, message });
    appendMessage(`You: ${message}`);
    chatInput.value = '';
  };
}

socket.on('private-message', (data) => {
  appendMessage(`Other: ${data.message}`);
});

// --- Signaling listeners ---
socket.on('user-joined', ({ id }) => {
  console.log('User joined:', id, '— you can Start Call now.');
  appendMessage('— Peer joined —');
});

socket.on('offer', async ({ offer }) => {
  if (!offer) return; // guard against null/undefined
  await ensureLocalStream();
  createPeer();
  addLocalTracksIfNeeded();

  try {
    await pc.setRemoteDescription(new RTCSessionDescription(offer));

    // Add any candidates that arrived early
    if (pendingRemoteCandidates.length) {
      for (const c of pendingRemoteCandidates) {
        try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch {}
      }
      pendingRemoteCandidates = [];
    }

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('answer', { roomId, answer: pc.localDescription });
  } catch (e) {
    console.error('Error handling offer:', e);
  }
});

socket.on('answer', async ({ answer }) => {
  if (!answer || !pc) return;
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(answer));

    // Flush buffered candidates (if any)
    if (pendingRemoteCandidates.length) {
      for (const c of pendingRemoteCandidates) {
        try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch {}
      }
      pendingRemoteCandidates = [];
    }
  } catch (e) {
    console.error('Error handling answer:', e);
  }
});

socket.on('ice-candidate', async ({ candidate }) => {
  if (!candidate || !pc) return;
  try {
    if (pc.remoteDescription) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } else {
      // Buffer until remoteDescription is set
      pendingRemoteCandidates.push(candidate);
    }
  } catch (e) {
    console.error('Error adding ICE candidate', e);
  }
});

socket.on('user-disconnected', ({ id }) => {
  console.log('Peer left:', id);
  appendMessage('— Peer left the room —');
});
