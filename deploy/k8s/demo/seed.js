/* global db, NumberDecimal, NumberInt, NumberLong -- mongosh globals */
// Sample data for the demo MongoDB containers (run once by the mongo image on an empty
// database, from /docker-entrypoint-initdb.d). Generic data only.
const shop = db.getSiblingDB('shop')
const products = ['Notebook', 'Pencil', 'Backpack', 'Desk lamp', 'Stapler', 'Water bottle']
shop.products.insertMany(
  products.map((name, i) => ({
    sku: `SKU-${1000 + i}`,
    name,
    price: NumberDecimal(((i + 1) * 3.5).toFixed(2)),
    tags: i % 2 === 0 ? ['office'] : ['school'],
    stock: NumberInt(20 + i * 7)
  }))
)
const orders = []
for (let i = 0; i < 200; i++) {
  orders.push({
    number: NumberLong(5000 + i),
    customer: `customer-${(i % 25) + 1}`,
    items: [{ sku: `SKU-${1000 + (i % products.length)}`, quantity: NumberInt((i % 4) + 1) }],
    status: ['new', 'paid', 'shipped', 'delivered'][i % 4],
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 3600 * 1000)
  })
}
shop.orders.insertMany(orders)
shop.orders.createIndex({ customer: 1, createdAt: -1 })
shop.customers.insertMany(
  Array.from({ length: 25 }, (_, i) => ({
    _id: `customer-${i + 1}`,
    name: `Customer ${i + 1}`,
    email: `customer${i + 1}@example.com`,
    since: new Date(Date.UTC(2025, i % 12, 1))
  }))
)
db.getSiblingDB('inventory').warehouses.insertMany([
  { code: 'WH-A', city: 'Example City', capacity: NumberInt(1200) },
  { code: 'WH-B', city: 'Sample Town', capacity: NumberInt(800) }
])
