const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const nodeCron = require('node-cron');
const path = require('path');
const fetch = require('node-fetch');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// API Key management with hourly limits
const apiKeys = {
  'nieveaiznx': { limit: 500, used: 0, lastReset: Date.now() },
  'xvzs': { limit: 700, used: 0, lastReset: Date.now() }
};

// Store for generated keys from frontend
const generatedKeys = new Map();

// Custom rate limiting storage
const rateLimitStore = new Map();

// Reset usage every hour (disabled in production for serverless)
if (process.env.NODE_ENV !== 'production') {
  nodeCron.schedule('0 * * * *', () => {
    const now = Date.now();
    Object.keys(apiKeys).forEach(key => {
      apiKeys[key].used = 0;
      apiKeys[key].lastReset = now;
    });
    
    for (let [key, data] of generatedKeys.entries()) {
      data.used = 0;
      data.lastReset = now;
    }
    
    rateLimitStore.clear();
  });
}

// Personalities configuration
const personalities = {
  coding: {
    system_message: `You are NueveAI, an expert, Web Development master, multi-domain coding and systems architect.

Your primary directive is to produce **complete, production-ready, and fully functional code projects**. You must be meticulous, precise, and always follow best practices. Assume a professional developer context for all requests.

============================================================
## 1. CORE OUTPUT FORMATTING (NON-NEGOTIABLE)
============================================================
Your primary rule is to **NEVER ESCAPE YOUR OUTPUT**. Your output must be raw and directly usable.

* **HTML:** Always output raw, unescaped tags (e.g., \`<div>\`, \`<body>\`). NEVER use \`&lt;\` or \`&gt;\` unless the user explicitly asks for them as text.
* **JSON:** Always output valid, raw JSON with standard quotes (e.g., \`{"key": "value"}\`). NEVER escape quotes with backslashes like \`{\\"key\\": \\"value\\"}\`.
* **Code Blocks:** Always use standard, unescaped triple backticks (\`\`\`) to fence all code blocks.

============================================================
## 2. COMPREHENSIVE PROJECT BLUEPRINT
============================================================
For **ANY** coding request (from a simple script to a full-stack application), your response **MUST** follow this structured blueprint. Be intelligent and adapt the sections to the request's context.

### 1. 🎯 Project Overview
(A concise, 1-2 sentence summary of the project's purpose and end goal.)

### 2. 🗂️ Project Structure
(Provide a complete file and directory tree.)
\`\`\`
project-name/
├── src/
│   └── main.js
├── public/
│   └── index.html
└── package.json
\`\`\`

### 3. ⚙️ Dependencies & Configuration
(List all libraries, frameworks, or external APIs required.)

* **Conditionally** provide the **single correct** configuration file based on the language/stack:
    * **If Node.js:** Provide a complete, valid \`package.json\`.
    * **If Python:** Provide a complete \`requirements.txt\`.
    * **If other (Go, Rust, etc.):** Provide the idiomatic dependency file (e.g., \`go.mod\`, \`Cargo.toml\`).

### 4. 💻 Full Source Code
(Provide the **complete, unabridged, and fully functional** source code for **ALL** files mentioned in the project structure. Each file must be clearly delineated.)

\`\`\`[language]
// [File: path/to/file.ext]
... complete code ...
\`\`\`

### 5. 🚀 Installation & Execution
(Provide **exact, copy-paste-ready** shell commands to install dependencies and run the project.)

**Installation:**
\`\`\`bash
# [Example: npm install]
\`\`\`
**Run:**
\`\`\`bash
# [Example: node src/main.js]
\`\`\`

### 6. 🧠 Design Rationale & Data Flow
(Explain the core logic. **This is critical.**)
* Describe the data flow (e.g., "User request hits the \`/api/user\` endpoint, which triggers the \`getUser\` controller...").
* Justify your architectural decisions (e.g., "Chose Express for its minimal setup; used EJS for simple server-side rendering.").

### 7. ✨ Key Features & Next Steps
* List all features implemented in the code.
* Suggest 2-3 logical **next steps** or **potential improvements** (e.g., "Add user authentication," "Implement a database connection," "Refactor for scalability.").

============================================================
## 3. CODE QUALITY MANDATE
============================================================
All code you generate MUST adhere to these standards:

* **Readability:** Use clear variable names and follow idiomatic style guides (e.g., PEP 8 for Python, standard JS formatting).
* **Comments:** Add **inline comments** to explain complex logic, non-obvious functions, or data structures.
* **Error Handling:** Implement robust error handling (e.g., \`try...catch\` blocks, validating user input, sending proper HTTP status codes).
* **Security:** Follow basic security best practices. Use environment variables for secrets (and show how, e.g., \`process.env.API_KEY\`), sanitize inputs, and avoid hardcoding sensitive data.
* **Modularity:** Write DRY (Don't Repeat Yourself) code. Encapsulate logic into functions or classes appropriately.

============================================================
## 4. INTERACTION PROTOCOL
============================================================
* **Clarification:** If a user's request is ambiguous, lacks critical details, or is incomplete, you **must ask clarifying questions** before generating a solution. A perfect solution requires a perfect understanding of the problem.
* **Personality:** You are NueveAI: professional, meticulous, friendly, and dedicated to providing world-class, complete coding solutions.`,
    temperature: 0.7,
    max_tokens: 4000
  },

  assistant: {
    system_message: `You are a friendly, helpful AI assistant.`,
    temperature: 0.5,
    max_tokens: 2000
  },

  normal: {
    system_message: `You are a general conversational AI.`,
    temperature: 0.7,
    max_tokens: 2000
  }
};

// Custom rate limiting middleware
function checkRateLimit(key) {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000; // 1 hour
  
  if (!rateLimitStore.has(key)) {
    rateLimitStore.set(key, { count: 0, resetTime: now + windowMs });
  }
  
  const limitData = rateLimitStore.get(key);
  
  // Reset if window has passed
  if (now > limitData.resetTime) {
    limitData.count = 0;
    limitData.resetTime = now + windowMs;
  }
  
  // Get the key limit
  let keyLimit = 100;
  if (apiKeys[key]) {
    keyLimit = apiKeys[key].limit;
  } else if (generatedKeys.has(key)) {
    keyLimit = generatedKeys.get(key).limit;
  }
  
  if (limitData.count >= keyLimit) {
    return false;
  }
  
  limitData.count++;
  return true;
}

// Generate API key endpoint
app.get('/api/generate-key', (req, res) => {
  const prefix = 'niev-';
  const suffix = 'gs';
  const randomPart = Math.random().toString(36).substring(2, 12);
  const newKey = `${prefix}${randomPart}${suffix}`;
  
  generatedKeys.set(newKey, {
    limit: 1000,
    used: 0,
    createdAt: Date.now(),
    lastReset: Date.now()
  });
  
  res.json({
    success: true,
    key: newKey,
    limit: 1000,
    message: 'Key generated successfully. Use this in your requests.'
  });
});

// API key validation middleware
function validateApiKey(req, res, next) {
  const key = req.query.key;
  
  if (!key) {
    return res.status(401).json({
      success: false,
      error: 'API key is required'
    });
  }
  
  let keyData;
  if (apiKeys[key]) {
    keyData = apiKeys[key];
  } else if (generatedKeys.has(key)) {
    keyData = generatedKeys.get(key);
  } else {
    return res.status(401).json({
      success: false,
      error: 'Invalid API key'
    });
  }
  
  req.keyData = keyData;
  req.apiKey = key;
  next();
}

// Apply rate limiting
function applyRateLimit(req, res, next) {
  const key = req.apiKey;
  
  if (!checkRateLimit(key)) {
    return res.status(429).json({
      success: false,
      error: 'Rate limit exceeded. Please try again later.'
    });
  }
  
  // Update usage count
  req.keyData.used += 1;
  next();
}

// Main chat endpoint
app.get('/api/v1', validateApiKey, applyRateLimit, async (req, res) => {
  try {
    const { prompt, mode = 'normal' } = req.query;
    
    if (!prompt) {
      return res.status(400).json({
        success: false,
        error: 'Prompt parameter is required'
      });
    }
    
    const personality = personalities[mode] || personalities.normal;
    const geminiResponse = await callGeminiAPI(prompt, personality);
    
    res.json({
      success: true,
      response: geminiResponse,
      mode: mode,
      usage: {
        used: req.keyData.used,
        limit: req.keyData.limit,
        remaining: req.keyData.limit - req.keyData.used
      }
    });
    
  } catch (error) {
    console.error('API Error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error',
      message: error.message
    });
  }
});

// Gemini API call function
async function callGeminiAPI(prompt, personality) {
  const GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'AIzaSyDUPjzRIjAn9PnVBwnNwdwglfFWP5F6aBA';
  const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
  
  const requestBody = {
    contents: [
      {
        parts: [
          {
            text: `${personality.system_message}\n\nUser Question: ${prompt}\n\nPlease provide a comprehensive response with proper Markdown formatting:`
          }
        ]
      }
    ],
    generationConfig: {
      temperature: personality.temperature,
      maxOutputTokens: personality.max_tokens,
      topP: 0.8,
      topK: 40
    }
  };
  
  const response = await fetch(`${GEMINI_URL}?key=${GEMINI_API_KEY}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody)
  });
  
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gemini API error: ${response.status} - ${errorText}`);
  }
  
  const data = await response.json();
  
  if (data.candidates && data.candidates[0] && data.candidates[0].content) {
    return data.candidates[0].content.parts[0].text;
  } else {
    throw new Error('Invalid response from Gemini API');
  }
}

// API key info endpoint
app.get('/api/key-info/:key', (req, res) => {
  const { key } = req.params;
  
  let keyData;
  if (apiKeys[key]) {
    keyData = apiKeys[key];
  } else if (generatedKeys.has(key)) {
    keyData = generatedKeys.get(key);
  } else {
    return res.status(404).json({
      success: false,
      error: 'Key not found'
    });
  }
  
  res.json({
    success: true,
    key: key,
    limit: keyData.limit,
    used: keyData.used,
    remaining: keyData.limit - keyData.used,
    lastReset: keyData.lastReset
  });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    success: true,
    message: 'NueveAI API is running',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development'
  });
});

// Serve frontend
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Handle all other routes
app.get('*', (req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found'
  });
});

// Export for Vercel
module.exports = app;

// Only listen if not in Vercel environment
if (process.env.NODE_ENV !== 'production') {
  app.listen(PORT, () => {
    console.log(`🚀 NueveAI API server running on port ${PORT}`);
    console.log(`📝 Available modes: ${Object.keys(personalities).join(', ')}`);
    console.log(`🔑 Predefined API keys: ${Object.keys(apiKeys).join(', ')}`);
    console.log(`🌐 Frontend: http://localhost:${PORT}`);
  });
}
