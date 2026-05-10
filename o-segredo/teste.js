require('dotenv').config();

async function teste() {
  console.log('🔄 Testando conexão com a OpenRouter...\n');

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'HTTP-Referer': 'https://localhost',
      'X-Title': 'O Segredo Bot',
    },
    body: JSON.stringify({
      model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
      messages: [{ role: 'user', content: 'Diga "funcionou!" em português.' }],
      max_tokens: 50,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error(`❌ Erro ${res.status}: ${err}`);
    return;
  }

  const data = await res.json();
  console.log('✅ Resposta:', data.choices[0].message.content);
  console.log('🎉 Sua chave OpenRouter está funcionando! O bot está pronto para rodar.');
}

teste().catch(err => console.error('❌ Erro:', err.message));
