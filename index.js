#!/usr/bin/env node
// Base Gas Predictor - Predicts gas prices using simple moving average

const BASE_RPC = process.env.BASE_RPC || 'https://mainnet.base.org';
const PORT = process.env.PORT || 3003;

// In-memory storage for gas history
const gasHistory = [];
const MAX_HISTORY = 60; // Keep last 60 readings

async function fetchGasPrice() {
  const response = await fetch(BASE_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'eth_gasPrice',
      params: [],
      id: 1
    })
  });
  
  const data = await response.json();
  if (data.result) {
    return parseInt(data.result, 16) / 1e9; // Convert to Gwei
  }
  return null;
}

async function fetchEthPrice() {
  try {
    const priceRes = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd');
    const priceData = await priceRes.json();
    return priceData.ethereum?.usd || 2000;
  } catch (e) {
    return 2000;
  }
}

function calculatePrediction(history) {
  if (history.length < 5) {
    return { predicted: history[history.length - 1] || 0, trend: 'insufficient_data' };
  }
  
  // Simple moving average of last 5 readings
  const recent = history.slice(-5);
  const sma = recent.reduce((a, b) => a + b, 0) / recent.length;
  
  // Calculate trend
  const first = recent[0];
  const last = recent[recent.length - 1];
  const trend = last > first * 1.1 ? 'rising' : last < first * 0.9 ? 'falling' : 'stable';
  
  return {
    predicted: parseFloat(sma.toFixed(2)),
    trend,
    confidence: history.length >= 20 ? 'high' : history.length >= 10 ? 'medium' : 'low'
  };
}

function calculateTransactionCost(gasGwei, gasLimit = 21000, ethPrice) {
  const feeEth = (gasGwei * 1e9 * gasLimit) / 1e18;
  return {
    eth: parseFloat(feeEth.toFixed(6)),
    usd: parseFloat((feeEth * ethPrice).toFixed(2))
  };
}

async function handleRequest(req, res) {
  // Set CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json');
  
  const url = req.url;
  
  if (url === '/health') {
    res.end(JSON.stringify({ status: 'ok', service: 'base-gas-predictor' }));
    return;
  }
  
  if (url === '/predict' || url === '/api/predict') {
    const currentGas = await fetchGasPrice();
    const ethPrice = await fetchEthPrice();
    
    if (currentGas) {
      gasHistory.push(currentGas);
      if (gasHistory.length > MAX_HISTORY) gasHistory.shift();
      
      const prediction = calculatePrediction(gasHistory);
      const currentCost = calculateTransactionCost(currentGas, 21000, ethPrice);
      const predictedCost = calculateTransactionCost(prediction.predicted, 21000, ethPrice);
      
      res.end(JSON.stringify({
        current: {
          gas_gwei: parseFloat(currentGas.toFixed(2)),
          eth_price: ethPrice,
          tx_cost_21000: currentCost
        },
        prediction: {
          predicted_gwei: prediction.predicted,
          trend: prediction.trend,
          confidence: prediction.confidence,
          predicted_tx_cost: predictedCost,
          samples: gasHistory.length
        },
        recommendation: prediction.trend === 'falling' ? 'Wait for lower gas' : 
                        prediction.trend === 'rising' ? 'Send now before gas rises' : 'Gas is stable',
        timestamp: new Date().toISOString()
      }, null, 2));
    } else {
      res.end(JSON.stringify({ error: 'Failed to fetch gas price' }));
    }
    return;
  }
  
  if (url === '/history' || url === '/api/history') {
    res.end(JSON.stringify({
      history: gasHistory.map((g, i) => ({
        gas_gwei: parseFloat(g.toFixed(2)),
        index: i
      })),
      count: gasHistory.length
    }));
    return;
  }
  
  // Default: redirect to predict
  res.writeHead(302, { 'Location': '/predict' });
  res.end();
}

// Start server
const http = require('http');
const server = http.createServer(handleRequest);

server.listen(PORT, () => {
  console.log(`Base Gas Predictor running on port ${PORT}`);
  console.log(`Endpoints:`);
  console.log(`  /health - Health check`);
  console.log(`  /predict - Get current gas + prediction`);
  console.log(`  /history - Get gas history`);
});

// Initial gas fetch to populate history
(async () => {
  for (let i = 0; i < 5; i++) {
    const gas = await fetchGasPrice();
    if (gas) gasHistory.push(gas);
    await new Promise(r => setTimeout(r, 2000));
  }
  console.log(`Initial gas history: ${gasHistory.length} samples`);
})();
