-- SSC captures the photo live inside the application and only takes a signature upload
-- of 10-20 KB (6x2 cm for CHSL and MTS, 4x2 cm for CGL). The seed in forms.sql still had
-- the old 100x120 px, 4-12 KB photo and a 1-6 KB signature.
-- Rule checked 2026-12-06. Sources (they quote the SSC notices):
--   https://www.pw.live/ssc/exams/ssc-chsl-photo-and-signature-size
--   https://www.pw.live/ssc/exams/ssc-cgl-photo-and-signature-size-2026
--   https://testbook.com/ssc-mts/signature-resize
-- Only rows still carrying the old seeded values change, so specs an owner already edited
-- in the owner panel are kept.

UPDATE forms
SET photo_specs = NULL,
    signature_specs = '{"width":600,"height":200,"minKB":10,"maxKB":20,"format":"jpg","bg":"white","source":"https://www.pw.live/ssc/exams/ssc-chsl-photo-and-signature-size","checked":"2026-12-06"}'::jsonb
WHERE short_name IN ('SSC CHSL', 'SSC MTS')
  AND photo_specs->>'width' = '100' AND photo_specs->>'maxKB' = '12';

UPDATE forms
SET photo_specs = NULL,
    signature_specs = '{"width":400,"height":200,"minKB":10,"maxKB":20,"format":"jpg","bg":"white","source":"https://www.pw.live/ssc/exams/ssc-cgl-photo-and-signature-size-2026","checked":"2026-12-06"}'::jsonb
WHERE short_name = 'SSC CGL'
  AND photo_specs->>'width' = '100' AND photo_specs->>'maxKB' = '12';
