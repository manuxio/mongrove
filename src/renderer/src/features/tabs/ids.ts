/** DOM ids linking a tab to its panel (aria-controls / aria-labelledby). */
export const tabElementId = (tabId: string): string => `tab-el-${tabId}`
export const tabPanelId = (tabId: string): string => `tab-panel-${tabId}`
