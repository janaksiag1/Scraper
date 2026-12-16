function escapeCsvField(value) {
  const str = String(value ?? '');
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatTimestampForFilename(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${yyyy}-${mm}-${dd}_${hh}-${min}`;
}

export function exportInventoryToCsv({ products, store, categoryLabel = 'All', lastSyncedAt }) {
  const headers = [
    'Store Name',
    'Emirate/Location',
    'Store ID',
    'Category',
    'Sub-Category',
    'Product Name',
    'Reference SKU',
    'Color',
    'Price (AED)',
    'Overall Stock Status',
    'Available Sizes',
    'Low Stock Sizes',
    'Out of Stock Sizes',
    'Restocked Today (Yes/No)',
    'Product Image URL',
    'Zara UAE Product URL',
    'Last Synced Timestamp',
  ];

  const rows = products.map((item) => {
    const stock = item.storeStock?.[store.storeId] || {
      overallStatus: 'OUT_OF_STOCK',
      sizes: {},
      restockedToday: false,
    };

    const availableSizes = [];
    const lowStockSizes = [];
    const outOfStockSizes = [];

    Object.entries(stock.sizes || {}).forEach(([size, status]) => {
      if (status === 'IN_STOCK') availableSizes.push(size);
      else if (status === 'LOW_STOCK') lowStockSizes.push(size);
      else outOfStockSizes.push(size);
    });

    return [
      store.name,
      store.location,
      store.storeId,
      item.category,
      item.subCategory,
      item.name,
      item.reference,
      item.color,
      item.priceAed,
      stock.overallStatus,
      availableSizes.join(' | ') || 'None',
      lowStockSizes.join(' | ') || 'None',
      outOfStockSizes.join(' | ') || 'None',
      stock.restockedToday ? 'Yes' : 'No',
      item.imageUrl || '',
      item.zaraUrl || '',
      item.lastSyncedAt || lastSyncedAt || new Date().toISOString(),
    ]
      .map(escapeCsvField)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(escapeCsvField).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const safeStoreName = store.name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const safeCat = categoryLabel.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const filename = `Zara_UAE_${safeStoreName}_${safeCat}_${formatTimestampForFilename()}.csv`;

  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return filename;
}
