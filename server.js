const express = require('express');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(__dirname));

// Stability AI Image Generation Proxy
app.post('/api/generate-image', async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) {
    return res.status(400).json({ error: 'Prompt is required' });
  }

  const apiKey = process.env.STABILITY_API_KEY;
  if (!apiKey || apiKey === 'your_stability_api_key_here') {
    return res.status(500).json({ 
      error: 'Stability AI API key is not configured in the server .env file.' 
    });
  }

  try {
    const formData = new FormData();
    formData.append('prompt', prompt);
    formData.append('output_format', 'webp');

    const response = await fetch('https://api.stability.ai/v2beta/stable-image/generate/core', {
      method: 'POST',
      headers: {
        'authorization': `Bearer ${apiKey}`,
        'accept': 'image/*'
      },
      body: formData
    });

    if (!response.ok) {
      const errText = await response.text();
      let errMsg = `Stability AI API error (${response.status})`;
      try {
        const errJson = JSON.parse(errText);
        if (errJson.errors && errJson.errors.length > 0) {
          errMsg += `: ${errJson.errors.join(', ')}`;
        } else if (errJson.message) {
          errMsg += `: ${errJson.message}`;
        }
      } catch {
        errMsg += `: ${errText.slice(0, 150)}`;
      }
      return res.status(response.status).json({ error: errMsg });
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    
    res.setHeader('Content-Type', 'image/webp');
    res.send(buffer);

  } catch (err) {
    console.error('Image generation error:', err);
    res.status(500).json({ error: 'Server error during image generation: ' + err.message });
  }
});

// Fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Chatbot server running at http://localhost:${PORT}`);
});
