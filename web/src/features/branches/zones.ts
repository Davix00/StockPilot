import type { Branch, DashboardBranch } from '../../api/types.ts'

/** The distribution center leads its zone; the stores follow by name. */
export function groupByZone(branches: Branch[], figures: DashboardBranch[]) {
  return [...new Map(branches.map((b) => [b.zoneId, b.zoneName]))]
    .sort(([a], [b]) => a - b)
    .map(([zoneId, name]) => {
      const rows = branches
        .filter((b) => b.zoneId === zoneId)
        .sort((a, b) => Number(b.isDistributionCenter) - Number(a.isDistributionCenter) || a.name.localeCompare(b.name))
        .map((branch) => {
          const found = figures.find((f) => f.branchId === branch.id)
          return { branch, inventoryValue: found?.inventoryValue ?? 0, openStockouts: found?.openStockouts ?? 0 }
        })
      return {
        name,
        rows,
        inventoryValue: rows.reduce((sum, row) => sum + row.inventoryValue, 0),
        openStockouts: rows.reduce((sum, row) => sum + row.openStockouts, 0),
      }
    })
}
