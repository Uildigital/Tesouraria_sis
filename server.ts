import app from './server/app';

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`\n🚀 Servidor Supabase Rodando!`);
  console.log(`🔗 Local: http://localhost:${PORT}\n`);
});
