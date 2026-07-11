// Deterministic sample dataset generated in SQL (hash(i) as a stable PRNG).
export const SAMPLE_SQL = `
CREATE OR REPLACE TABLE customers AS
SELECT
  i::INT AS id,
  (['Aurora','Kestrel','Vanta','Lumen','Petra','Halcyon','Basil','Nimbus','Cobalt','Ember'])[1 + (hash(i) % 10)::INT]
    || ' ' ||
  (['Labs','Systems','Media','Foods','Grid','Bio','Works','Co'])[1 + (hash(i * 3) % 8)::INT] AS name,
  (['EMEA','AMER','APAC'])[1 + (hash(i * 5) % 3)::INT] AS region,
  (['enterprise','mid-market','startup'])[1 + (hash(i * 7) % 3)::INT] AS segment,
  TIMESTAMP '2023-01-01' + ((hash(i * 11) % 900)::INT) * INTERVAL 1 DAY AS created_at
FROM range(1, 41) t(i);

CREATE OR REPLACE TABLE products AS
SELECT * FROM (VALUES
  (1,  'Ultralight Desk',    'furniture',   549.00),
  (2,  'Ergo Chair Pro',     'furniture',   429.00),
  (3,  'Standing Mat',       'furniture',    79.00),
  (4,  'Mechanical Keyboard','electronics', 159.00),
  (5,  'Trackball Mouse',    'electronics',  89.00),
  (6,  '4K Monitor 27"',     'electronics', 389.00),
  (7,  'USB-C Dock',         'electronics', 199.00),
  (8,  'Notebook A5 (3pk)',  'stationery',   24.00),
  (9,  'Fountain Pen',       'stationery',   68.00),
  (10, 'Desk Lamp',          'lighting',    119.00),
  (11, 'Monitor Light Bar',  'lighting',     99.00),
  (12, 'Cable Kit',          'accessories',  39.00)
) p(id, name, category, price);

CREATE OR REPLACE TABLE orders AS
WITH base AS (
  SELECT
    i::INT AS id,
    (1 + (hash(i * 31) % 40))::INT AS customer_id,
    (1 + (hash(i * 17) % 12))::INT AS product_id,
    (1 + (hash(i * 13) % 5))::INT AS quantity,
    TIMESTAMP '2024-01-01' + ((hash(i * 7) % 920)::INT) * INTERVAL 1 DAY
      + ((hash(i * 19) % 24)::INT) * INTERVAL 1 HOUR AS created_at,
    (['completed','completed','completed','completed','pending','refunded'])[1 + (hash(i * 23) % 6)::INT] AS status
  FROM range(1, 1501) t(i)
)
SELECT b.id, b.customer_id, b.product_id, b.quantity,
       round(b.quantity * p.price, 2) AS total,
       b.status, b.created_at
FROM base b
JOIN products p ON p.id = b.product_id;
`;

export const SAMPLE_QUERY = `-- Top customers by revenue · since 2025
SELECT
  c.name,
  c.region,
  COUNT(o.id)   AS orders,
  SUM(o.total)  AS revenue
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.created_at >= '2025-01-01'
GROUP BY c.name, c.region
ORDER BY revenue DESC
LIMIT 20;
`;
