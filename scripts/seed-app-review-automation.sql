-- Synthetic automation data for the BINO App Review tenant.
-- demo = true records messages without sending them and skips external finance writes.
DO $$
DECLARE
  c uuid := '4d914525-559a-405c-b28e-a753d05eab2f';
  t record;
  w uuid;
  q uuid;
  p uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.clients WHERE id = c) THEN
    RAISE EXCEPTION 'App Review tenant not found';
  END IF;

  INSERT INTO public.automation_settings (client_id, demo, expense_ai_enabled)
  VALUES (c, true, false)
  ON CONFLICT (client_id) DO UPDATE SET demo = true, paused = false, expense_ai_enabled = false;

  INSERT INTO public.automation_policies (client_id, action, mode)
  SELECT c, a, 'approve'
  FROM unnest(ARRAY['ticket_assign', 'ticket_followup', 'ticket_vendor', 'ticket_schedule', 'ticket_quote', 'ticket_verify', 'ticket_prevent']) a
  ON CONFLICT (client_id, action) DO NOTHING;

  SELECT id INTO w FROM public.workers WHERE client_id = c AND is_active AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
  IF w IS NOT NULL THEN
    INSERT INTO public.worker_dispatch_profiles (worker_id, client_id, trades, on_call)
    VALUES (w, c, ARRAY['plumbing', 'electrical'], true)
    ON CONFLICT (worker_id) DO NOTHING;
  END IF;

  SELECT id, project_id, ticket_number, description INTO t
  FROM public.tickets
  WHERE client_id = c AND status <> 'CLOSED' AND deleted_at IS NULL AND project_id IS NOT NULL
  ORDER BY created_at DESC LIMIT 1;

  IF t.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.automation_exceptions WHERE client_id = c AND dedupe_key = 'demo:quote') THEN
    INSERT INTO public.ticket_quotes (client_id, ticket_id, worker_id, amount, description)
    VALUES (c, t.id, w, 1850, 'החלפת משאבת מים ובדיקת לחץ')
    RETURNING id INTO q;
    INSERT INTO public.automation_exceptions (client_id, project_id, kind, dedupe_key, title, detail, entity_type, entity_id, payload)
    VALUES (c, t.project_id, 'ticket_quote', 'demo:quote', format('הצעת מחיר של 1,850 ₪ לתקלה #%s', t.ticket_number),
      'החלפת משאבת מים ובדיקת לחץ', 'ticket_quote', q, jsonb_build_object('ticket_id', t.id, 'amount', 1850, 'unusual', false));
  END IF;

  p := t.project_id;
  IF p IS NULL THEN
    SELECT id INTO p FROM public.projects WHERE client_id = c ORDER BY created_at LIMIT 1;
  END IF;

  IF p IS NOT NULL THEN
    INSERT INTO public.automation_exceptions (client_id, project_id, kind, dedupe_key, title, detail, payload)
    VALUES (c, p, 'ticket_prevent', 'demo:prevent', 'מומלצת תחזוקה מונעת לאינסטלציה',
      '4 תקלות אינסטלציה בבניין ב־90 הימים האחרונים.', jsonb_build_object('topic', 'plumbing', 'label', 'אינסטלציה', 'count', 4))
    ON CONFLICT (client_id, dedupe_key) DO NOTHING;
  END IF;

  INSERT INTO public.automation_activity (client_id, project_id, action, dedupe_key, summary, minutes_saved, created_at)
  VALUES
    (c, p, 'ticket_assign', 'demo:a1', 'תקלת נזילה שויכה אוטומטית לעובד המתאים', 5, now() - interval '2 days'),
    (c, p, 'ticket_schedule', 'demo:a2', 'תואם ביקור מול הדייר ונשמר ביומן', 6, now() - interval '1 day'),
    (c, p, 'ticket_verify', 'demo:a3', 'הדייר אישר שהתקלה תוקנה', 4, now() - interval '5 hours'),
    (c, p, 'ticket_followup', 'demo:a4', 'נשלחה תזכורת לעובד על תקלה שלא התקדמה', 3, now() - interval '3 hours')
  ON CONFLICT (client_id, dedupe_key) DO NOTHING;
END $$;
