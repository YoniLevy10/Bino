-- Align table comment with gate.ts: missing row = chat OFF (explicit opt-in).
COMMENT ON TABLE public.client_whatsapp_ai_chat IS
  'Opt-in WhatsApp AI chatbot per client. Missing row or enabled=false = existing non-AI flow; enabled=true required when WHATSAPP_AI_CHAT_ENABLED=true.';
