-- Align table comment with gate.ts: missing row = chat ON (default-on; enabled=false opts out).
COMMENT ON TABLE public.client_whatsapp_ai_chat IS
  'Per-client WhatsApp AI chatbot flag. Missing row = ON when WHATSAPP_AI_CHAT_ENABLED=true; enabled=false opts out; enabled=true keeps chat on.';
