/**
 * Fills a LOCAL backend with believable businesses, one company account per industry template plus "main" with
 * every module on, so each screen can be checked with real data. Everything goes through the public API.
 *
 *   ERP_PLATFORM_TOKEN=… node scripts/seed-demo.mjs [tenant,tenant…]
 *
 * Creates an account when it is missing and leaves one alone when it already has items. Refuses a remote server.
 * Sign in: company account = the template name with hyphens (retail, restaurant…), owner@example.com / DemoPassw0rd1.
 */
const API = (process.env.ERP_API || 'http://localhost:8080').replace(/\/api\/v1\/?$/, '');
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(API)) throw new Error('Demo data is only for a local server');
const TOKEN = process.env.ERP_PLATFORM_TOKEN || '';
const EMAIL = process.env.ERP_EMAIL || 'owner@example.com';
const PASSWORD = process.env.ERP_PASSWORD || 'DemoPassw0rd1';

const DAY = 86_400_000;
const today = new Date();
const day = (back) => new Date(today - back * DAY).toISOString().slice(0, 10);
const ts = (d) => d + 'T00:00:00Z';

// [code, name, unit, cost, price, opening quantity, category, options]
const TRADE = {
  retail: {
    company: 'Al Madina Mart', vendors: ['Unilever Distributor', 'Nestle Agency', 'City Wholesale'], customers: ['Ayesha Khan', 'Bilal Ahmed', 'Hamza Traders', 'Sana Malik', 'Usman Tariq'],
    items: [['SHAMP-200', 'Sunsilk Shampoo 200 ml', 'pcs', 285, 350, 60, 'Personal care'], ['SOAP-LUX', 'Lux Soap 130 g', 'pcs', 98, 130, 140, 'Personal care'], ['MILK-1L', 'Milk Pack 1 litre', 'pcs', 255, 290, 90, 'Dairy'], ['YOG-400', 'Yogurt 400 g', 'pcs', 120, 150, 40, 'Dairy'], ['COLA-15', 'Cola 1.5 litre', 'pcs', 150, 190, 120, 'Drinks'], ['WATER-15', 'Mineral Water 1.5 litre', 'pcs', 62, 90, 200, 'Drinks'], ['JUICE-1L', 'Mango Juice 1 litre', 'pcs', 230, 285, 48, 'Drinks'], ['CHIPS-L', 'Potato Chips Large', 'pcs', 78, 100, 150, 'Snacks'], ['BISC-FP', 'Biscuit Family Pack', 'pcs', 88, 120, 110, 'Snacks'], ['RICE-5', 'Basmati Rice 5 kg', 'pcs', 1480, 1750, 30, 'Grocery'], ['OIL-1', 'Cooking Oil 1 litre', 'pcs', 495, 560, 70, 'Grocery'], ['TEA-430', 'Black Tea 430 g', 'pcs', 780, 900, 36, 'Grocery'], ['SUGAR', 'Sugar loose', 'kg', 142, 160, 250, 'Grocery']],
  },
  wholesale: {
    company: 'Karachi Wholesale House', vendors: ['Habib Oil Mills', 'Punjab Rice Mills', 'Shan Foods'], customers: ['Rehman General Store', 'Bismillah Mart', 'Faisal Kiryana', 'New Star Traders', 'Madni Store'],
    items: [['OIL-16', 'Cooking Oil 16 litre tin', 'pcs', 7600, 8150, 120, 'Oil and ghee'], ['GHEE-5', 'Vegetable Ghee 5 kg', 'pcs', 2450, 2640, 160, 'Oil and ghee'], ['RICE-25', 'Super Basmati 25 kg bag', 'pcs', 7050, 7600, 200, 'Grains'], ['FLOUR-20', 'Wheat Flour 20 kg bag', 'pcs', 1900, 2080, 300, 'Grains'], ['SUGAR-50', 'Sugar 50 kg bag', 'pcs', 6900, 7220, 90, 'Grains'], ['LENT-CH', 'Chana Daal', 'kg', 265, 295, 900, 'Pulses'], ['LENT-MA', 'Masoor Daal', 'kg', 290, 325, 700, 'Pulses'], ['MASALA-BX', 'Biryani Masala box of 144', 'pcs', 11800, 12900, 40, 'Spices']],
  },
  restaurant: {
    company: 'Lahori Grill House', vendors: ['Fresh Meat Co', 'Sabzi Mandi Supplier', 'Pepsi Agency'], customers: ['Walk-in regular', 'Office Lunch Club', 'Zainab Raza'],
    items: [['CHK', 'Chicken', 'kg', 560, 0, 80, 'Kitchen stock'], ['BEEF', 'Beef', 'kg', 1150, 0, 45, 'Kitchen stock'], ['RICE', 'Sella Rice', 'kg', 330, 0, 90, 'Kitchen stock'], ['BUN', 'Burger Bun', 'pcs', 28, 0, 240, 'Kitchen stock'], ['CHEESE', 'Cheese Slice', 'pcs', 32, 0, 300, 'Kitchen stock'], ['PEPSI', 'Pepsi 345 ml', 'pcs', 62, 110, 240, 'Drinks'], ['WATER', 'Water 500 ml', 'pcs', 30, 60, 240, 'Drinks']],
    dishes: [['BIRYANI', 'Chicken Biryani', 420, 'Rice', { CHK: '0.25', RICE: '0.2' }], ['KARAHI', 'Chicken Karahi half', 1250, 'Karahi', { CHK: '0.6' }], ['BEEF-BRG', 'Beef Burger', 620, 'Burgers', { BEEF: '0.15', BUN: '1', CHEESE: '1' }], ['ZINGER', 'Zinger Burger', 550, 'Burgers', { CHK: '0.18', BUN: '1', CHEESE: '1' }], ['TIKKA', 'Chicken Tikka', 480, 'BBQ', { CHK: '0.35' }], ['SEEKH', 'Seekh Kabab 4 pcs', 780, 'BBQ', { BEEF: '0.3' }]],
  },
  bakery: {
    company: 'Golden Crust Bakery', vendors: ['Flour Mill Direct', 'Dairy Fresh', 'Baking Supplies Co'], customers: ['Cafe Bloom', 'School Canteen', 'Maryam Iqbal'],
    items: [['FLOUR', 'Fine Flour', 'kg', 128, 0, 400, 'Ingredients'], ['SUGAR', 'Sugar', 'kg', 145, 0, 150, 'Ingredients'], ['BUTTER', 'Butter', 'kg', 1350, 0, 60, 'Ingredients'], ['EGG', 'Eggs', 'pcs', 24, 0, 900, 'Ingredients'], ['CREAM', 'Whipping Cream', 'kg', 980, 0, 30, 'Ingredients'], ['JUICE', 'Juice Box', 'pcs', 48, 70, 120, 'Drinks']],
    dishes: [['BREAD', 'Milk Bread large', 180, 'Bread', { FLOUR: '0.45', SUGAR: '0.03', BUTTER: '0.02' }], ['CROIS', 'Butter Croissant', 220, 'Pastry', { FLOUR: '0.07', BUTTER: '0.04' }], ['CAKE-1', 'Chocolate Cake 2 lb', 1850, 'Cakes', { FLOUR: '0.3', SUGAR: '0.35', EGG: '5', CREAM: '0.4' }], ['COOKIE', 'Butter Cookies 500 g', 750, 'Biscuits', { FLOUR: '0.25', SUGAR: '0.12', BUTTER: '0.15' }]],
  },
  pharmacy: {
    company: 'Shifa Pharmacy', vendors: ['GSK Distributor', 'Getz Pharma Agency', 'Medi Surgical'], customers: ['Dr Farooq Clinic', 'Nadia Hussain', 'Imran Qureshi'],
    items: [['PANADOL', 'Panadol 500 mg', 'tablet', 2.6, 3.5, 2000, 'Tablets and capsules', { lots: true, expiry: true }], ['AUGMENTIN', 'Augmentin 625 mg', 'tablet', 38, 46, 480, 'Tablets and capsules', { lots: true, expiry: true }], ['RISEK', 'Risek 20 mg', 'capsule', 26, 32, 560, 'Tablets and capsules', { lots: true, expiry: true }], ['BRUFEN-S', 'Brufen Syrup 120 ml', 'pcs', 92, 115, 70, 'Syrups and suspensions', { lots: true, expiry: true }], ['ORS', 'ORS Sachet', 'pcs', 18, 25, 300, 'Over the counter', { lots: true, expiry: true }], ['GLOVES', 'Surgical Gloves pair', 'pair', 32, 50, 260, 'Surgical supplies'], ['THERMO', 'Digital Thermometer', 'pcs', 310, 450, 24, 'Surgical supplies']],
  },
  apparel: {
    company: 'Rang Boutique', vendors: ['Faisalabad Fabrics', 'Denim Works'], customers: ['Hira Saeed', 'Mahnoor Ali', 'Boutique Corner'],
    items: [['KURTA-M', 'Cotton Kurta M', 'pcs', 1450, 2490, 30, 'Men'], ['KURTA-L', 'Cotton Kurta L', 'pcs', 1450, 2490, 34, 'Men'], ['JEANS-32', 'Slim Jeans 32', 'pcs', 1900, 3290, 26, 'Men'], ['LAWN-3P', 'Lawn 3 Piece unstitched', 'pcs', 2850, 4690, 45, 'Women'], ['SHAWL', 'Pashmina Shawl', 'pcs', 2200, 3850, 18, 'Women'], ['KIDS-TS', 'Kids T-shirt', 'pcs', 420, 790, 80, 'Kids'], ['SCARF', 'Silk Scarf', 'pcs', 520, 990, 50, 'Accessories']],
  },
  electronics: {
    company: 'Metro Electronics', vendors: ['Samsung Distributor', 'Haier Pakistan', 'Anker Imports'], customers: ['Kashif Mehmood', 'Prime Offices', 'Asad Javed'],
    items: [['TV-43', 'LED TV 43 inch', 'pcs', 82000, 94500, 9, 'Televisions'], ['AC-15', 'Inverter AC 1.5 ton', 'pcs', 138000, 156000, 7, 'Air conditioners'], ['FRIDGE', 'Refrigerator 14 cft', 'pcs', 98000, 112500, 6, 'Refrigerators'], ['CHARGER', 'USB-C Charger 25 W', 'pcs', 1900, 2800, 60, 'Accessories'], ['CABLE-HD', 'HDMI Cable 2 m', 'pcs', 420, 850, 90, 'Accessories'], ['BUDS', 'Wireless Earbuds', 'pcs', 5200, 7500, 25, 'Audio'], ['IRON', 'Steam Iron', 'pcs', 4300, 5900, 18, 'Small appliances']],
  },
  manufacturing: {
    company: 'Oakline Furniture Works', vendors: ['Timber Traders', 'Hardware House', 'Foam Industries'], customers: ['Office Mart', 'Royal Interiors', 'Greenfield School'],
    items: [['WOOD-SH', 'Sheesham Plank', 'pcs', 2100, 0, 420, 'Raw material'], ['PLY-18', 'Plywood 18 mm sheet', 'pcs', 5400, 0, 80, 'Raw material'], ['SCREW', 'Wood Screw', 'pcs', 3, 0, 6000, 'Hardware'], ['FOAM', 'Seat Foam', 'pcs', 650, 0, 180, 'Raw material'], ['POLISH', 'Wood Polish', 'l', 890, 0, 60, 'Raw material']],
    made: [['CHAIR', 'Dining Chair', 14500, { 'WOOD-SH': '2', SCREW: '16', FOAM: '1', POLISH: '0.2' }], ['TABLE', 'Dining Table 6 seat', 58000, { 'WOOD-SH': '9', SCREW: '40', POLISH: '0.8' }], ['DESK', 'Office Desk', 32500, { 'PLY-18': '2', SCREW: '30', POLISH: '0.4' }]],
  },
  'process-manufacturing': {
    company: 'Pure Chem Industries', vendors: ['Chemical Importers', 'Packaging Plus'], customers: ['Clean Home Stores', 'Metro Distribution', 'Hotel Supplies Co'],
    items: [['LABSA', 'Labsa', 'kg', 410, 0, 900, 'Chemicals'], ['CAUSTIC', 'Caustic Soda', 'kg', 165, 0, 700, 'Chemicals'], ['FRAG', 'Lemon Fragrance', 'kg', 2800, 0, 40, 'Chemicals'], ['BOTTLE', 'Bottle 1 litre', 'pcs', 24, 0, 3000, 'Packing']],
    made: [['DISH-1L', 'Dishwash Liquid 1 litre', 260, { LABSA: '0.15', CAUSTIC: '0.05', FRAG: '0.005', BOTTLE: '1' }], ['FLOOR-1L', 'Floor Cleaner 1 litre', 310, { LABSA: '0.1', FRAG: '0.01', BOTTLE: '1' }]],
  },
  fmcg: {
    company: 'Indus Distribution', vendors: ['Beverage Company', 'Snack Foods Ltd'], customers: ['Shop 21 Saddar', 'Corner Mart', 'Al Noor Store', 'Highway Tuck Shop', 'Family Superstore'],
    items: [['CRT-COLA', 'Cola 1.5 litre carton of 6', 'pcs', 880, 960, 400, 'Beverages'], ['CRT-WATER', 'Water 500 ml carton of 12', 'pcs', 330, 380, 500, 'Beverages'], ['CRT-CHIPS', 'Chips carton of 48', 'pcs', 2150, 2350, 180, 'Snacks'], ['CRT-BISC', 'Biscuit carton of 24', 'pcs', 1080, 1190, 260, 'Snacks'], ['CRT-SOAP', 'Soap carton of 72', 'pcs', 6700, 7250, 80, 'Household']],
  },
  construction: {
    company: 'Skyline Builders', vendors: ['Lucky Cement Dealer', 'Amreli Steel Agency', 'Crush Supplier', 'Naveed Electrical (sub)'], customers: ['Green Valley Housing', 'Mr Shahid Residence'],
    items: [['CEMENT', 'Cement 50 kg bag', 'pcs', 1390, 1450, 900, 'Materials'], ['STEEL-12', 'Steel Bar 12 mm', 'kg', 262, 275, 9000, 'Materials'], ['BRICK', 'Bricks', 'pcs', 17, 19, 25000, 'Materials'], ['SAND', 'Ravi Sand', 'pcs', 65, 75, 1800, 'Materials'], ['CABLE', 'Electric Cable 90 m coil', 'pcs', 9800, 10500, 35, 'Electrical']],
  },
  services: {
    company: 'Brightpath Consulting', vendors: ['Office Landlord', 'Cloud Hosting Co'], customers: ['Nexus Textiles', 'Orbit Logistics', 'Falcon Foods'],
    items: [['PAPER', 'A4 Paper Ream', 'pcs', 1150, 1400, 40, 'Supplies']],
    services: [['CONS-HR', 'Consulting hour', 6500], ['AUDIT', 'Systems audit', 185000], ['SUPPORT', 'Monthly support', 75000]],
  },
};
TRADE.main = { ...TRADE.retail, company: 'Demo Traders', dishes: TRADE.restaurant.dishes.slice(0, 4), made: TRADE.manufacturing.made };
TRADE.main.items = [...TRADE.retail.items, ...TRADE.restaurant.items.slice(0, 5), ...TRADE.manufacturing.items];

const STAFF = [['Ali Raza', 'Supervisor', 62000], ['Fatima Noor', 'Accountant', 75000], ['Kamran Shah', 'Technician', 45000], ['Rabia Aslam', 'Office Assistant', 40000], ['Tahir Mahmood', 'Driver', 38000], ['Zeeshan Haider', 'Helper', 35000]];

async function call(method, path, body, headers = {}) {
  const r = await fetch(API + '/api/v1' + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (r.status === 429) {
    // Sign-in is limited per minute.
    await new Promise((ok) => setTimeout(ok, 15_000));
    return call(method, path, body, headers);
  }
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} ${r.status}: ${data?.detail ?? data?.title ?? text} ${JSON.stringify(data?.errors ?? data?.fields ?? data?.invalid_params ?? '')}`), { status: r.status });
  return data;
}

/** `spec` is a template name, or account=template to fill a second account of the same trade. */
async function seed(spec) {
  const [name, trade = name] = spec.split('=');
  const t = TRADE[trade];
  if (!t) throw new Error('no such trade: ' + trade);
  const login = () => call('POST', '/auth/login', { tenant: name, email: EMAIL, password: PASSWORD });
  let s = await login().catch((e) => { if (e.status !== 401 && e.status !== 404) throw e; });
  if (!s) {
    if (!TOKEN) throw new Error('set ERP_PLATFORM_TOKEN to create ' + name);
    await call('POST', '/platform/tenants', { tenant_name: t.company, slug: name, company_name: t.company, company_code: 'MAIN', base_currency: 'PKR', country: 'PK', timezone: 'Asia/Karachi', owner_name: 'Demo Owner', owner_email: EMAIL, owner_password: PASSWORD, ...(trade === 'main' ? {} : { industry_template: trade.replace('-', '_') }) }, { 'X-Platform-Token': TOKEN });
    s = await login();
  }
  const auth = { Authorization: 'Bearer ' + s.access_token };
  const company = (await call('GET', '/auth/me', undefined, auth)).companies[0].id;
  auth['X-Company-Id'] = company;
  const get = (p) => call('GET', p, undefined, auth);
  const post = (p, b) => call('POST', p, b, auth);
  /** A record the company may already have been opened with (its modules bring the basics): that one, or a new one. */
  const use = (p, b) =>
    post(p, b).catch(async (e) => {
      if (e.status !== 409) throw e;
      const l = await get(p);
      return (l.items ?? l.data).find((x) => (b.code ? x.code === b.code : x.name === b.name));
    });
  if ((await get('/inventory/items?limit=1')).items?.length) return `${name}: already has data, left alone`;

  const on = new Set((await get('/company/modules')).modules);
  const wh = (await get('/warehouses')).items.find((w) => w.code === 'MAIN').id;
  const skipped = [];
  /** One part of the story; a part that fails is reported, and the others go on. */
  const part = async (title, fn) => { try { await fn(); } catch (e) { skipped.push(`${title}: ${e.message}`); } };

  const known = (await get('/inventory/categories')).items;
  const cats = new Map(known.map((c) => [c.name, c.id]));
  const cat = async (n) => {
    const code = n.toUpperCase().replace(/[^A-Z]+/g, '-').slice(0, 12);
    if (!cats.has(n)) cats.set(n, known.find((c) => c.code === code)?.id ?? (await post('/inventory/categories', { code, name: n })).id);
    return cats.get(n);
  };
  const item = {};
  const lotFor = (x) => (x.tracking === 'lot' ? { lot_no: `${x.code}-A1`, ...(x.has_expiry ? { expiry_date: day(-420) } : {}) } : {});
  const madeLot = (x) => { const l = lotFor(x); return l.expiry_date ? { ...l, expiry_date: ts(l.expiry_date) } : l; };
  for (const [code, label, unit, cost, price, qty, category, opt] of t.items)
    item[code] = { code, cost, price, qty, ...opt, ...(await post('/inventory/items', { code, name: label, unit, cost_price: String(cost), sale_price: String(price), category_id: await cat(category), reorder_level: String(Math.ceil(qty / 5)), ...opt })) };
  for (const [code, label, price] of t.services ?? []) item[code] = { code, price, ...(await post('/inventory/items', { code, name: label, unit: 'pcs', item_type: 'service', sale_price: String(price), category_id: await cat('Services') })) };

  const vendors = [], customers = [];
  for (const [i, n] of t.vendors.entries()) vendors.push((await post('/core/parties', { name: n, is_vendor: true, kind: 'organisation', phone: `021 555 ${1000 + i * 37}`, vendor: { credit_days: 30 } })).id);
  for (const [i, n] of t.customers.entries()) customers.push((await post('/core/parties', { name: n, is_customer: true, phone: `0300 555 ${1000 + i * 53}`, customer: on.has('credit') ? { credit_limit: '900000', credit_days: 15 } : {} })).id);

  // Owner's money first, so that cash never goes below zero.
  await part('capital', async () => {
    const acc = (await get('/acct/accounts?limit=100')).items;
    const by = (role, sub) => acc.find((a) => a.roles?.includes(role)) ?? acc.find((a) => a.subtype === sub || a.type === sub);
    await post('/acct/journals', { doc_date: day(40), memo: 'Owner capital', lines: [{ account_id: by('bank').id, debit: '9000000' }, { account_id: by('cash').id, debit: '1500000' }, { account_id: acc.find((a) => a.type === 'equity' && !a.is_group && !a.is_control).id, credit: '10500000' }] });
  });

  // Serial-tracked goods: every unit bought has its number, and each sale takes the next ones.
  const buySerials = (x, n) => {
    if (x.tracking !== 'serial') return {};
    x.units ??= [];
    const fresh = Array.from({ length: n }, (_, k) => `${x.code}-${String((x.bought ?? 0) + k + 1).padStart(4, '0')}`);
    x.bought = (x.bought ?? 0) + n;
    x.units.push(...fresh);
    return { serials: fresh };
  };
  const sellLine = (x, qty) => ({ item_id: x.id, qty, ...(x.tracking === 'serial' ? { serials: x.units.splice(0, +qty) } : {}) });
  const stock = Object.values(item).filter((x) => x.qty);
  const some = (l, i, n) => Array.from({ length: Math.min(n, l.length) }, (_, k) => l[(i * 3 + k) % l.length]);
  await part('purchases', async () => {
    for (const [i, v] of vendors.entries()) {
      const mine = stock.filter((_, k) => k % vendors.length === i);
      if (!mine.length) continue;
      await post('/purchase/quick-purchases', { vendor_id: v, warehouse_id: wh, doc_date: day(33 - i), vendor_ref: `INV-${7401 + i}`, lines: mine.map((x) => ({ item_id: x.id, entered_qty: String(x.qty), unit_price: String(x.cost), ...lotFor(x), ...buySerials(x, x.qty) })), ...(i === 0 ? { payment: { method: 'bank' } } : {}) });
    }
    await post('/purchase/quick-purchases', { vendor_id: vendors[0], warehouse_id: wh, doc_date: day(9), vendor_ref: 'INV-7460', lines: some(stock, 0, 3).map((x) => ({ item_id: x.id, entered_qty: String(Math.ceil(x.qty / 4)), unit_price: String(x.cost), ...lotFor(x), ...buySerials(x, Math.ceil(x.qty / 4)) })) });
    await post('/purchase/vendor-payments', { vendor_id: vendors[1], method: 'bank', amount: '20000', doc_date: day(12), reference: 'TRF-3381' });
  });

  if (on.has('assembly') || on.has('manufacturing'))
    await part('recipes', async () => {
      for (const [code, label, price, category, recipe] of t.dishes ?? []) {
        item[code] = { code, price, ...(await post('/inventory/items', { code, name: label, unit: 'pcs', sale_price: String(price), category_id: await cat(category) })) };
        const bom = await post('/mfg/boms', { item_id: item[code].id, output_qty: '1', lines: Object.entries(recipe).map(([c, q]) => ({ item_id: item[c].id, qty: q })) });
        await post('/mfg/assemblies', { warehouse_id: wh, date: ts(day(8)), item_id: item[code].id, bom_id: bom.id, qty: price > 1000 ? '20' : '40', ...madeLot(item[code]) });
      }
    });
  if (on.has('manufacturing'))
    await part('work orders', async () => {
      await post('/mfg/work-centers', { code: 'CUT', name: 'Cutting', capacity_per_day: '480', labor_rate: '450', machine_rate: '600', overhead_rate: '120' });
      await post('/mfg/work-centers', { code: 'ASM', name: 'Assembly bench', capacity_per_day: '960', labor_rate: '400', machine_rate: '0', overhead_rate: '100' });
      for (const [i, [code, label, price, recipe]] of (t.made ?? []).entries()) {
        item[code] = { code, price, ...(await post('/inventory/items', { code, name: label, unit: 'pcs', sale_price: String(price), category_id: await cat('Finished goods') })) };
        const bom = await post('/mfg/boms', { item_id: item[code].id, output_qty: '1', lines: Object.entries(recipe).map(([c, q]) => ({ item_id: item[c].id, qty: q })) });
        const make = async (qty, back) => post('/mfg/work-orders', { warehouse_id: wh, date: ts(day(back)), item_id: item[code].id, bom_id: bom.id, qty: String(qty), planned_start: ts(day(back)), planned_end: ts(day(back - 3)) });
        const n = price < 1000 ? 600 : price < 20000 ? 30 : 20;
        const wo = await make(n, 20);
        await post(`/mfg/work-orders/${wo.id}/release`);
        await post(`/mfg/work-orders/${wo.id}/completions`, { date: ts(day(18)), qty: String(n), final: true, ...madeLot(item[code]) });
        await post(`/mfg/work-orders/${wo.id}/close`, { date: ts(day(18)) });
        const open = await make(4 + i, 2);
        if (i < 2) await post(`/mfg/work-orders/${open.id}/release`);
      }
    });

  const forSale = Object.values(item).filter((x) => x.price);
  const qtyOf = (x, i) => String(x.price > 50000 ? 1 : x.price > 5000 ? 1 + (i % 2) : 1 + (i % 4));
  const line = (x, i) => ({ item_id: x.id, qty: qtyOf(x, i) });
  await part('sales', async () => {
    for (let i = 0; i < 16; i++) {
      const credit = i % 3 === 1;
      await post('/sales/quick-sales', { date: day((t.made ? 17 : 28) - Math.floor(i * (t.made ? 1.05 : 1.75))), warehouse_id: wh, ...(credit || i % 4 === 0 ? { customer_id: customers[i % customers.length] } : {}), lines: some(forSale, i, 1 + (i % 3)).map((x) => sellLine(x, trade === 'bakery' ? '1' : qtyOf(x, i))), ...(credit ? {} : { payments: [{ method: i % 2 ? 'bank' : 'cash' }] }) });
    }
    await post('/sales/receipts', { customer_id: customers[1 % customers.length], date: day(4), method: 'cash', amount: '500' });
  });
  await part('expenses', async () => {
    const heads = (await get('/acct/accounts?limit=100&type=expense')).items.filter((a) => a.type === 'expense' && !a.is_group && !a.is_control);
    const head = (re) => heads.find((h) => re.test(h.name)) ?? heads[0];
    for (const [i, [re, amount, memo]] of [[/rent/i, 85000, 'Shop rent'], [/electric|utilit/i, 32400, 'Electricity bill'], [/fuel|transport|vehicle/i, 9200, 'Fuel'], [/repair|maint/i, 6500, 'Repairs'], [/tea|entertain|office|station/i, 3100, 'Tea and stationery']].entries())
      await post('/acct/expenses', { doc_date: day(22 - i * 4), method: i % 2 ? 'cash' : 'bank', notes: memo, lines: [{ account_id: head(re).id, amount: String(amount), memo }] });
  });

  if (on.has('pos'))
    await part('till', async () => {
      const term = await use('/pos/terminals', { code: 'TILL-1', name: 'Front counter', warehouse_id: wh, max_line_discount_pct: '10' });
      if (on.has('restaurant')) {
        for (let i = 1; i <= 10; i++) await use('/pos/tables', { code: 'T' + i, area: i <= 6 ? 'Main hall' : 'Family hall', seats: i % 3 ? 4 : 6 });
        const cats = async (...n) => Promise.all(n.map(cat));
        await use('/pos/kitchen-stations', { name: 'Kitchen', sort: 1, category_ids: await cats('Rice', 'Karahi', 'Burgers') });
        await use('/pos/kitchen-stations', { name: 'Grill', sort: 2, category_ids: await cats('BBQ') });
        await post('/pos/delivery-zones', { name: 'Gulshan', charge: '120', free_above: '3000' });
        await post('/pos/delivery-zones', { name: 'Clifton', charge: '200' });
        await post('/pos/riders', { name: 'Waqas', phone: '0301 5550101' });
      }
      const shift = await post('/pos/shifts', { terminal_id: term.id, opening_float: '5000', business_date: day(1) });
      const shelf = forSale.filter((x) => x.price < 200000 && (!on.has('restaurant') || x.price < 5000));
      for (let i = 0; i < 8; i++) {
        const picked = some(shelf, i + 1, 1 + (i % 3));
        const total = picked.reduce((sum, x) => sum + x.price * +qtyOf(x, i), 0);
        await post('/pos/sales', { shift_id: shift.id, ...(i % 3 === 0 ? { customer_id: customers[i % customers.length] } : {}), lines: picked.map((x) => sellLine(x, qtyOf(x, i))), tenders: [i % 4 === 3 ? { method: 'card', amount: total.toFixed(2), reference: 'AUTH-' + (4410 + i) } : { method: 'cash' }] });
      }
      if (on.has('restaurant')) {
        const tables = (await get('/pos/tables')).items;
        const dishes = Object.values(item).filter((x) => (t.dishes ?? []).some((d) => d[0] === x.code));
        for (const [i, tb] of tables.slice(0, 3).entries()) await post('/pos/kitchen-tickets', { shift_id: shift.id, table_id: tb.id, order_type: 'dine_in', covers: 2 + i, lines: some(dishes, i, 2).map((x) => ({ item_id: x.id, name: x.name, qty: String(1 + i) })) });
      }
      if (on.has('restaurant')) {
        const z = Object.values(item).find((x) => x.code === 'ZINGER') ?? forSale.at(-1);
        const g = await post('/inventory/modifier-groups', { name: 'Spice level', min_choices: 1, max_choices: 1, options: [{ name: 'Mild', price: '0' }, { name: 'Hot', price: '0' }, { name: 'Extra cheese', price: '60' }] });
        await call('PUT', `/inventory/modifier-groups/${g.id}/items`, { item_ids: [z.id] }, auth);
      }
      await post('/inventory/promotions', { name: 'Weekend 10% off', kind: 'percent', rule: { item_ids: [forSale[0].id], percent: '10', days: 96 }, is_active: true });
      await post('/pos/coupons', { code: 'EID10', kind: 'percent', value: '10', name: 'Eid offer', is_active: true });
    });

  if (on.has('sales_advanced'))
    await part('orders', async () => {
      for (let i = 0; i < 4; i++) await post('/sales/quotations', { customer_id: customers[i % customers.length], date: day(14 - i * 3), valid_until: day(-10), lines: some(forSale, i, 2).map((x) => line(x, i)) });
      for (let i = 0; i < 4; i++) {
        const o = await post('/sales/orders', { customer_id: customers[(i + 1) % customers.length], warehouse_id: wh, date: day(10 - i * 2), expected_date: day(-3 - i), lines: some(forSale, i + 2, 2).map((x) => line(x, i)) });
        if (i === 0) await post(`/sales/orders/${o.id}/deliveries`, { date: day(6), lines: o.lines.map((l) => ({ order_line_id: l.id, qty: l.qty })) });
      }
    });
  if (on.has('purchase_advanced'))
    await part('purchase orders', async () => {
      for (let i = 0; i < 3; i++) {
        const o = await post('/purchase/orders', { vendor_id: vendors[i % vendors.length], warehouse_id: wh, doc_date: day(8 - i), expected_date: day(-5), lines: some(stock, i, 2).map((x) => ({ item_id: x.id, entered_qty: String(Math.ceil(x.qty / 5)), unit_price: String(x.cost) })) });
        if (i < 2) await post(`/purchase/orders/${o.id}/submit`);
      }
      await post('/purchase/requisitions', { needed_by: day(-7), notes: 'Running low', lines: some(stock, 1, 2).map((x) => ({ item_id: x.id, entered_qty: '10' })) });
    });
  if (on.has('wms'))
    await part('warehouse', async () => {
      await post(`/wms/warehouses/${wh}/setup`);
      await post('/wms/asns', { warehouse_id: wh, vendor_id: vendors[0], expected_date: ts(day(-2)), lines: some(stock, 0, 2).map((x) => ({ item_id: x.id, qty: '20' })) });
    });

  if (on.has('hr'))
    await part('people', async () => {
      const dep = await use('/hr/departments', { code: 'OPS', name: 'Operations' });
      const off = await use('/hr/departments', { code: 'ADMIN', name: 'Administration' });
      const shift = await use('/hr/shifts', { code: 'DAY', name: 'Day shift', start_time: '09:00', end_time: '18:00', grace_minutes: 10, break_minutes: 60, half_day_minutes: 240, ot_rules: { allowed: true, min_minutes: 30, round_to: 15, rate_normal: '1.5' } });
      const leave = await use('/hr/leave/types', { code: 'CL', name: 'Casual leave', is_paid: true, policy: { accrual: 'yearly_upfront', days_per_year: '10' } });
      let group, structure;
      if (on.has('payroll')) {
        await use('/payroll/components', { code: 'BASIC', name: 'Basic pay', kind: 'earning', calc: 'fixed', sort_order: 10, taxable: true });
        await use('/payroll/components', { code: 'HRA', name: 'House rent', kind: 'earning', calc: 'formula', formula: 'BASIC * 0.2', sort_order: 20, taxable: true });
        structure = await use('/payroll/structures', { code: 'STAFF', name: 'Staff', lines: [{ component: 'BASIC' }, { component: 'HRA' }] });
        group = await use('/payroll/pay-groups', { code: 'MONTHLY', name: 'Monthly staff', frequency: 'monthly', country: 'PK', tax_year_start_month: 7, pay_without_attendance: true });
      }
      const first = day(0).slice(0, 8) + '01';
      const prev = new Date(Date.UTC(+first.slice(0, 4), +first.slice(5, 7) - 2, 1)).toISOString().slice(0, 10);
      const emps = [];
      for (const [i, [n, role, pay]] of STAFF.entries()) {
        const des = await use('/hr/designations', { code: 'D' + (i + 1), name: role });
        const e = await post('/hr/employees', { name: n, phone: `0333 555 ${2000 + i * 41}`, department_id: i % 3 ? dep.id : off.id, designation_id: des.id, join_date: ts(prev), pay_type: 'monthly', default_shift_id: shift.id, weekly_off: [0], ...(group ? { pay_group_id: group.id } : {}) });
        emps.push(e);
        if (structure) await post('/payroll/salaries', { employee_id: e.id, structure_id: structure.id, effective_from: ts(prev), values: { BASIC: String(pay) } });
      }
      for (let d = 6; d >= 1; d--)
        for (const [i, e] of emps.entries()) {
          if (new Date(today - d * DAY).getUTCDay() === 0 || (i === 4 && d === 3)) continue;
          const late = (i + d) % 5 === 0 ? 25 : i;
          await post('/hr/attendance/punches', { employee_id: e.id, punched_at: `${day(d)}T09:${String(late).padStart(2, '0')}:00+05:00`, direction: 'in', source: 'manual', reason: 'Demo' });
          await post('/hr/attendance/punches', { employee_id: e.id, punched_at: `${day(d)}T18:${String(5 + i).padStart(2, '0')}:00+05:00`, direction: 'out', source: 'manual', reason: 'Demo' });
        }
      await post('/hr/attendance/compute', { from: ts(day(6)), to: ts(day(1)) });
      if (group) {
        const end = new Date(new Date(first + 'T00:00:00Z') - DAY).toISOString().slice(0, 10);
        const run = await post('/payroll/runs', { pay_group_id: group.id, period_start: ts(prev), period_end: ts(end) });
        await post(`/payroll/runs/${run.id}/compute`);
        await post(`/payroll/runs/${run.id}/approve`);
        await post(`/payroll/runs/${run.id}/post`);
      }
      await post('/hr/leave/accrue', { month: ts(first) });
      await post('/hr/leave/requests', { employee_id: emps[3].id, leave_type_id: leave.id, from_date: ts(day(-3)), to_date: ts(day(-3)), reason: 'Family event' });
    });

  if (on.has('projects'))
    await part('projects', async () => {
      const p = await post('/projects', { code: 'P-101', name: trade === 'services' ? 'ERP rollout, Nexus Textiles' : 'Green Valley Block A', customer_id: customers[0], warehouse_id: wh, start_date: ts(day(30)), end_date: ts(day(-90)), contract_value: '4500000', retention_pct: '5', budget: { material: '2100000', labor: '900000', subcontract: '500000', other: '150000' }, boq: [{ line_no: 1, description: 'Stage one', uom: 'pcs', qty: '100', rate: '20000' }, { line_no: 2, description: 'Stage two', uom: 'pcs', qty: '50', rate: '50000' }] });
      await post('/projects', { code: 'P-102', name: 'Second site survey', customer_id: customers[1], warehouse_id: wh, start_date: ts(day(5)), contract_value: '650000' });
      await post(`/projects/${p.id}/entries`, { kind: 'material', date: ts(day(15)), warehouse_id: wh, description: 'First issue', lines: [{ item_id: stock[0].id, qty: '10' }] });
      await post(`/projects/${p.id}/entries`, { kind: 'labor', date: ts(day(12)), description: 'Week 1', paid_from: 'cash', lines: [{ worker: 'Ali Raza', qty: '40', rate: '600' }] });
      await post(`/projects/${p.id}/entries`, { kind: 'expense', date: ts(day(10)), description: 'Site transport', amount: '18000', paid_from: 'cash' });
      await post(`/projects/${p.id}/entries`, { kind: 'bill', date: ts(day(5)), description: 'Progress bill 1', lines: [{ boq_line_id: p.boq[0].id, qty: '25' }] });
    });
  return [`${name}: seeded (${on.size} modules)`, ...skipped.map((x) => '   NOT SEEDED ' + x)].join('\n');
}

const list = process.argv[2]?.split(',') ?? Object.keys(TRADE);
const out = await Promise.all(list.map((n) => seed(n).catch((e) => `${n}: FAILED ${e.message}`)));
console.log(out.join('\n'));
if (out.some((x) => /FAILED|NOT SEEDED/.test(x))) process.exitCode = 1;
