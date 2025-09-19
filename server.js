const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const telnet = require('telnet-client');
const cors = require('cors');
const path = require('path');
const fetch = require('node-fetch'); // Make sure to install: npm install node-fetch@2

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Enable CORS
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from public directory
app.use(express.static(path.join(__dirname, 'public')));

// Store active projects and connections
const activeConnections = new Map();
const activeSockets = new Map();

// In-memory webhook config
let webhookConfig = {
  create: 'http://lab.octalearn.sd/webhooks/create_academy_for_user.sh',
  delete: 'http://lab.octalearn.sd/webhooks/delete_user_project.sh',
  gns3: 'http://102.130.255.187:3080'
};

// Endpoint to update webhook config
app.post('/api/webhook-config', (req, res) => {
  const { create, delete: del, gns3 } = req.body;
  if (create) webhookConfig.create = create;
  if (del) webhookConfig.delete = del;
  if (gns3) webhookConfig.gns3 = gns3;
  res.json({ status: 'success', message: 'Webhook/GNS3 URLs updated.' });
});

// Proxy endpoint to create a project via the webhook
app.post('/api/create-project', async (req, res) => {
  try {
    const { username } = req.body;
    if (!username) {
      return res.status(400).json({ status: 'error', message: 'Username is required' });
    }
    const webhookUrl = webhookConfig.create;
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `username=${encodeURIComponent(username)}`
    });
    if (!response.ok) {
      throw new Error(`Webhook returned status ${response.status}`);
    }
    const data = await response.json();
    if (data.status === 'success' && data.data) {
      activeConnections.set(data.data.project_id, data);
    }
    res.json(data);
  } catch (error) {
    console.error('Error calling webhook:', error);
    res.status(500).json({ 
      status: 'error', 
      message: 'Failed to create project: ' + error.message 
    });
  }
});

// Webhook endpoint to receive data from your script
app.post('/webhook', (req, res) => {
  try {
    const webhookData = req.body;
    
    // Validate the webhook data structure
    if (!webhookData || !webhookData.data || !webhookData.data.nodes_telnet) {
      return res.status(400).json({ error: 'Invalid webhook data format' });
    }
    
    // Store the project data
    const projectId = webhookData.data.project_id;
    activeConnections.set(projectId, webhookData);
    
    console.log(`Received webhook data for project: ${projectId}`);
    res.json({ status: 'success', message: 'Webhook data received' });
  } catch (error) {
    console.error('Error processing webhook:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get available projects
app.get('/projects', async (req, res) => {
  try {
    const projects = [];
    
    // Add projects from webhook data
    for (const [projectId, data] of activeConnections) {
      projects.push({
        project_id: projectId,
        project_name: data.data.project_name,
        source: 'webhook',
        devices: data.data.nodes_telnet.map(device => ({
          name: device.name,
          type: device.type,
          console_host: device.console_host,
          console_port: device.console_port
        }))
      });
    }
    
    // Add projects from GNS3 API
    try {
      const gns3Response = await fetch(`${webhookConfig.gns3}/v2/projects`);
      if (gns3Response.ok) {
        const gns3Projects = await gns3Response.json();
        
        gns3Projects.forEach(project => {
          // Only add projects that aren't already in our list
          if (!activeConnections.has(project.project_id)) {
            projects.push({
              project_id: project.project_id,
              project_name: project.name,
              source: 'gns3',
              status: project.status,
              filename: project.filename
            });
          }
        });
      }
    } catch (gns3Error) {
      console.error('Error fetching GNS3 projects:', gns3Error);
      // Continue with webhook projects only
    }
    
    res.json(projects);
  } catch (error) {
    console.error('Error loading projects:', error);
    res.status(500).json({ error: 'Failed to load projects' });
  }
});

// Get specific project details
app.get('/projects/:projectId', async (req, res) => {
  const projectId = req.params.projectId;
  
  // First check if we have webhook data for this project
  const projectData = activeConnections.get(projectId);
  
  if (projectData) {
    return res.json(projectData);
  }
  
  // If not in webhook data, try to get from GNS3 API
  try {
    const response = await fetch(`${webhookConfig.gns3}/v2/projects/${projectId}/nodes`);
    if (response.ok) {
      const nodes = await response.json();
      
      // Format the response to match webhook format
      const formattedData = {
        status: 'success',
        data: {
          project_id: projectId,
          project_name: 'GNS3 Project',
          nodes_telnet: nodes.map(node => ({
            name: node.name,
            type: node.node_type,
            status: node.status,
            console_host: node.console_host || '0.0.0.0',
            console_port: node.console || null,
            console_type: node.console_type || 'telnet'
          }))
        }
      };
      
      return res.json(formattedData);
    } else {
      return res.status(404).json({ error: 'Project not found' });
    }
  } catch (error) {
    console.error('Error fetching project details:', error);
    return res.status(500).json({ error: 'Failed to fetch project details' });
  }
});

// Update the WebSocket endpoint for terminal connections
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  
  let telnetConnection = null;
  
  socket.on('connect-to-device', async (data) => {
    const { projectId, deviceName } = data;
    
    try {
      // Get project data
      const projectResponse = await fetch(`${webhookConfig.gns3}/v2/projects/${projectId}/nodes`);
      if (!projectResponse.ok) {
        throw new Error(`Failed to get project data: ${projectResponse.status}`);
      }
      
      const nodes = await projectResponse.json();
      const device = nodes.find(node => node.name === deviceName);
      
      if (!device) {
        socket.emit('terminal-output', `\r\nError: Device ${deviceName} not found in project\r\n`);
        return;
      }
      
      // Get the actual console port (it might be different from what's in the webhook data)
      const consolePort = device.console;
      const consoleHost = device.console_host || '0.0.0.0';
      
      if (!consolePort) {
        socket.emit('terminal-output', `\r\nError: No console port available for ${deviceName}\r\n`);
        return;
      }
      
      socket.emit('terminal-output', `\r\nConnecting to ${deviceName} (${consoleHost}:${consolePort})...\r\n`);
      
      // Create Telnet connection with simpler parameters
      telnetConnection = new telnet();
      
      const params = {
        host: consoleHost,
        port: consolePort,
        timeout: 5000,
        negotiationMandatory: false,
        ors: '\r\n',
        irs: '\r\n',
        echoLines: false,
        suppressGoAhead: true,
        terminalHeight: 24,
        terminalWidth: 80
      };
      
      // Remove authentication prompts if not needed
      delete params.shellPrompt;
      delete params.loginPrompt;
      delete params.passwordPrompt;
      delete params.username;
      delete params.password;
      
      await telnetConnection.connect(params);
      socket.emit('terminal-output', `\r\nConnected to ${deviceName}! You can now start typing commands.\r\n`);
      
      // Store the connection with the socket ID
      activeSockets.set(socket.id, telnetConnection);
      
      // Handle incoming data from Telnet
      telnetConnection.on('data', (data) => {
        socket.emit('terminal-output', data.toString());
      });
      
      // Handle Telnet errors
      telnetConnection.on('error', (error) => {
        console.error('Telnet error:', error);
        socket.emit('terminal-output', `\r\nTelnet error: ${error.message}\r\n`);
      });
      
      // Handle Telnet close
      telnetConnection.on('close', () => {
        socket.emit('terminal-output', `\r\nConnection to ${deviceName} closed\r\n`);
        activeSockets.delete(socket.id);
      });
      
    } catch (error) {
      console.error('Connection failed:', error);
      socket.emit('terminal-output', `\r\nConnection failed: ${error.message}\r\n`);
      
      // Provide more specific error messages
      if (error.message.includes('ECONNREFUSED')) {
        socket.emit('terminal-output', '\r\nError: Connection refused. The device may not be running or the port may be closed.\r\n');
      } else if (error.message.includes('ETIMEDOUT')) {
        socket.emit('terminal-output', '\r\nError: Connection timed out. The device may not be responding.\r\n');
      } else if (error.message.includes('ENOTFOUND')) {
        socket.emit('terminal-output', '\r\nError: Host not found. Check the device configuration.\r\n');
      }
    }
  });
  
  // Handle data from the web terminal
  socket.on('terminal-input', (data) => {
    const connection = activeSockets.get(socket.id);
    if (connection) {
      try {
        connection.send(data);
      } catch (error) {
        console.error('Error sending data to telnet:', error);
        socket.emit('terminal-output', `\r\nError sending command: ${error.message}\r\n`);
      }
    }
  });
  
  // Handle disconnection
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    const connection = activeSockets.get(socket.id);
    if (connection) {
      try {
        connection.end();
      } catch (error) {
        console.error('Error closing telnet connection:', error);
      }
      activeSockets.delete(socket.id);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
/// Proxy endpoint to delete a project via the webhook
app.post('/api/delete-project', async (req, res) => {
  try {
    const { project_id } = req.body;
    if (!project_id) {
      return res.status(400).json({ status: 'error', message: 'Project ID is required' });
    }
    // Find username by project_id
    let username = null;
    for (const [pid, data] of activeConnections) {
      if (pid === project_id && data.data && data.data.project_name) {
        username = data.data.project_name;
        break;
      }
    }
    if (!username) {
      // Try to get from GNS3 API
      const gns3Response = await fetch(`${webhookConfig.gns3}/v2/projects`);
      if (gns3Response.ok) {
        const gns3Projects = await gns3Response.json();
        const found = gns3Projects.find(p => p.project_id === project_id);
        if (found) username = found.name;
      }
    }
    if (!username) {
      return res.status(404).json({ status: 'error', message: 'Project not found' });
    }
    const webhookUrl = webhookConfig.delete;
    const formData = new URLSearchParams();
    formData.append('username', username);
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formData
    });
    if (!response.ok) {
      throw new Error(`Webhook returned status ${response.status}`);
    }
    const data = await response.json();
    if (data.status === 'success' && data.data && data.data.project_id) {
      activeConnections.delete(data.data.project_id);
    }
    res.json(data);
  } catch (error) {
    console.error('Error calling delete webhook:', error);
    res.status(500).json({ 
      status: 'error', 
      message: 'Failed to delete project: ' + error.message 
    });
  }
});

// Force delete project using direct GNS3 API
app.post('/api/force-delete-project', async (req, res) => {
  try {
    const { project_id } = req.body;
    if (!project_id) {
      return res.status(400).json({ status: 'error', message: 'Project ID is required' });
    }
    // Find username by project_id
    let username = null;
    for (const [pid, data] of activeConnections) {
      if (pid === project_id && data.data && data.data.project_name) {
        username = data.data.project_name;
        break;
      }
    }
    if (!username) {
      // Try to get from GNS3 API
      const gns3Response = await fetch(`${webhookConfig.gns3}/v2/projects`);
      if (gns3Response.ok) {
        const gns3Projects = await gns3Response.json();
        const found = gns3Projects.find(p => p.project_id === project_id);
        if (found) username = found.name;
      }
    }
    if (!username) {
      return res.status(404).json({ status: 'error', message: 'Project not found' });
    }
    // Stop all nodes first
    const nodesResponse = await fetch(`${webhookConfig.gns3}/v2/projects/${project_id}/nodes`);
    if (nodesResponse.ok) {
      const nodes = await nodesResponse.json();
      for (const node of nodes) {
        if (node.status === 'started') {
          await fetch(`${webhookConfig.gns3}/v2/projects/${project_id}/nodes/${node.node_id}/stop`, {
            method: 'POST'
          });
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      }
    }
    // Close project if it's open
    // Get project status
    let projectStatus = null;
    const gns3Response = await fetch(`${webhookConfig.gns3}/v2/projects`);
    if (gns3Response.ok) {
      const gns3Projects = await gns3Response.json();
      const found = gns3Projects.find(p => p.project_id === project_id);
      if (found) projectStatus = found.status;
    }
    if (projectStatus === 'opened') {
      await fetch(`${webhookConfig.gns3}/v2/projects/${project_id}/close`, {
        method: 'POST'
      });
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    // Delete the project
    const deleteResponse = await fetch(`${webhookConfig.gns3}/v2/projects/${project_id}`, {
      method: 'DELETE'
    });
    if (!deleteResponse.ok) {
      throw new Error(`Failed to delete project: ${deleteResponse.status}`);
    }
    activeConnections.delete(project_id);
    res.json({ 
      status: 'success', 
      message: 'Project force deleted successfully',
      data: { project_id: project_id, username: username }
    });
  } catch (error) {
    console.error('Error force deleting project:', error);
    res.status(500).json({ 
      status: 'error', 
      message: 'Failed to force delete project: ' + error.message 
    });
  }
});
