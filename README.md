# GNS3 Web Terminal

A web-based terminal and project management UI for GNS3 labs, with webhook integration and dynamic server configuration.

## Features
- Create, list, and delete GNS3 projects via webhooks
- Connect to device consoles via Telnet in the browser
- Dynamically configure webhook URLs and GNS3 server URL from the web UI
- Project and device selection via dropdowns
- Modern, responsive UI

---

## Prerequisites
- **Node.js** (v18.x recommended)
- **npm** (comes with Node.js)
- **GNS3 server** (remote or local, with API access)
- **Webhooks** for project creation and deletion (see below)

---

## Installation & Setup

1. **Clone or copy the project files**
   ```bash
   git clone <your-repo-url> gns3-web-terminal
   cd gns3-web-terminal
   ```

2. **Install dependencies**
   ```bash
   npm install
   # If not present, install node-fetch v2:
   npm install node-fetch@2
   # If not present, install telnet-client:
   npm install telnet-client
   ```

3. **Configure Webhooks and GNS3 Server**
   - Start the server (see below)
   - Open the web UI in your browser (default: http://localhost:3000)
   - Scroll to the bottom "Webhook Configuration" section
   - Enter your webhook URLs for project creation and deletion
   - Enter your GNS3 server URL (e.g., `http://127.0.0.1:3080` or your remote server)
   - Click **Save Webhook URLs**

4. **Prepare GNS3 Server**
   - Ensure your GNS3 server is running and accessible from the machine running this web terminal
   - The GNS3 server must have its API enabled (default: port 3080)
   - Make sure your firewall allows access to the GNS3 API and device console ports

5. **Prepare Webhooks**
   - You must have working webhook scripts or endpoints for project creation and deletion
   - These should accept POST requests with a `username` parameter and return JSON
   - Example webhook endpoints:
     - Create: `http://yourdomain/webhooks/create_academy_for_user.sh`
     - Delete: `http://yourdomain/webhooks/delete_user_project.sh`

---

## Running the Server

```bash
node server.js
```

- The server will start on port 3000 by default (or set `PORT` env variable)
- Open your browser to `http://localhost:3000`

---

## Usage Guide

1. **Create Project**
   - Go to the "Create Project" tab
   - Enter a username and click **Create Project**
   - The webhook will be called and the project created in GNS3

2. **Connect to Devices**
   - Go to the "Connect to Devices" tab
   - Select a project and device from the dropdowns
   - Click **Connect** to open a Telnet terminal in the browser

3. **Delete Project**
   - Go to the "Delete Project" tab
   - Select a project from the dropdown and click **Delete Project**
   - Or use the **Force Delete** option for direct GNS3 API deletion

4. **Configure Webhooks and GNS3 Server**
   - Use the configuration panel at the bottom of the page
   - Enter or update the webhook URLs and GNS3 server URL as needed
   - Click **Save Webhook URLs** to apply changes

---

## Environment Variables
- `PORT` (optional): Set the port for the web server (default: 3000)

---

## Notes
- All configuration is stored in memory; restarting the server will reset webhook and GNS3 server URLs to their defaults
- The web terminal uses Telnet to connect to device consoles; ensure your devices are configured for Telnet access
- For production, consider using a process manager (e.g., pm2) and HTTPS

---

## Troubleshooting
- **Cannot connect to GNS3 server:**
  - Check the GNS3 server URL in the config panel
  - Ensure the GNS3 server is running and accessible
- **Webhooks not working:**
  - Check the webhook URLs and ensure your scripts are reachable and executable
  - Check server logs for error messages
- **Telnet connection issues:**
  - Ensure device console ports are open and reachable
  - Check firewall settings

---

## License
MIT
