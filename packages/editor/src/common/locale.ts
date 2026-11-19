export type EditorLanguage = 'zh-CN' | 'en'

function readLanguage(): EditorLanguage {
    if (typeof window === 'undefined') return 'en'
    const requested = new URLSearchParams(window.location.search).get('lang')
    if (requested === 'zh-CN' || requested === 'en') return requested
    try {
        const stored = window.localStorage.getItem('factorio-editor-language')
        if (stored === 'zh-CN' || stored === 'en') return stored
    } catch {
        /* Storage is optional for the embedded viewer. */
    }
    return window.location.pathname.startsWith('/fbe/') ? 'zh-CN' : 'en'
}

const language = readLanguage()
export function editorLanguage(): EditorLanguage {
    return language
}

const chinese: Record<string, string> = {
    Inventory: '物品栏',
    'Select Recipe': '选择配方',
    'Select Module': '选择插件',
    'Select Icon': '选择图标',
    'Select Filter': '选择筛选物品',
    Information: '建筑信息',
    'Blueprint Info': '蓝图信息',
    'Blueprint Book': '蓝图簿',
    Blueprint: '蓝图',
    'Name:': '名称：',
    'Icons:': '图标：',
    'Description:': '说明：',
    'Icon:': '图标：',
    'Text:': '文本：',
    'Recipe:': '配方：',
    'Modules:': '插件：',
    'Count:': '数量：',
    'Filter:': '筛选：',
    'Filters:': '筛选：',
    Whitelist: '白名单',
    Blacklist: '黑名单',
    'Override stack size': '覆盖抓取数量',
    'Input priority:': '输入优先：',
    'Output priority:': '输出优先：',
    Right: '右',
    Left: '左',
    'Station Name:': '车站名称：',
    'Enable train limit': '启用列车上限',
    'Request from buffer chests': '允许从绿箱请求物品',
    "Always show text in 'Alt-mode'": '详细信息模式始终显示文字',
    'Conditions (read only):': '条件（只读）：',
    'Snap to grid': '吸附到网格',
    'Toggle snap to grid': '切换网格吸附',
    'Grid size': '网格大小',
    'Grid position': '网格位置',
    Absolute: '绝对',
    Relative: '相对',
    'Width:': '宽度：',
    'Height:': '高度：',
    'Bill of Materials': '组件清单',
    Entities: '实体',
    Tiles: '地砖',
    'Nothing to build': '无建造材料',
    Import: '导入',
    Export: '导出',
    Paste: '粘贴',
    Replace: '替换',
    Append: '追加',
    'Copy link': '复制链接',
    'The current blueprint is empty.': '当前蓝图为空。',
    'Paste a blueprint string here...': '在此粘贴蓝图串…',
    'Paste a blueprint string first.': '请先粘贴蓝图串。',
    'Fills the field above with the clipboard': '将剪贴板内容填入上方文本框。',
    'Replaces the whole blueprint with the one above.': '将当前蓝图替换为上方的蓝图。',
    'Allows to add the one above on top of the current blueprint.': '将上方蓝图追加到当前蓝图。',
    'Copies a link that opens this blueprint in the editor.': '复制这张蓝图的编辑链接。',
    'Deconstruction planner': '拆除规划器',
    'Upgrade planner': '升级规划器',
    'Nested further, not shown': '更深层的蓝图簿',
    'Unknown entry': '未知条目',
    Undo: '撤销',
    Redo: '重做',
    'Rotate active quickbars': '切换快捷栏',
    'Make copper wire': '铜线',
    'Make red wire': '红线',
    'Make green wire': '绿线',
    'Export image': '导出图片',
    'Export string': '导出蓝图串',
    'Import string': '导入蓝图串',
    'Recipe (takes entity effects into account):': '实际配方（含建筑加成）：',
    'Crafting speed:': '制造速度：',
    'Power consumption:': '耗电量：',
    'Speed:': '速度：',
    'items/s': '件/秒',
    'depends on what sits at each end': '取决于两端连接的设备',
    CREATIVE: '创造模式',
    and: '且',
    or: '或',
    '(rail)': '（轨道）',
    ' (temporary)': '（临时）',
    '(unnamed)': '（未命名）',
    when: '条件',
    entity: '个实体',
    entities: '个实体',
    tile: '格地砖',
    tiles: '格地砖',
    'Schedule: none': '无时刻表',
    'Schedule:': '列车时刻表：',
    'no stops': '无停靠站',
    'Time passed': '经过时间',
    Inactivity: '无活动',
    'Full cargo': '货物装满',
    'Empty cargo': '货物清空',
    'Cargo not empty': '货物未清空',
    'Passenger present': '有乘客',
    'Passenger not present': '无乘客',
    'At station': '位于车站',
    'Not at station': '不在车站',
    'Destination not full': '目的地未满',
    'Destination full or no path': '目的地已满或无可用路线',
    'Interrupts:': '中断：',
    'Group:': '分组：',
    Temporary: '临时',
    'Wait:': '等待：',
    AND: '且',
    OR: '或',
}

export function uiText(english: string): string {
    return language === 'zh-CN' && Object.hasOwn(chinese, english) ? chinese[english] : english
}

export async function fetchGameData(): Promise<string> {
    let filename = 'data.json'
    if (location.pathname.startsWith('/fbe/') || new URLSearchParams(location.search).has('lang')) {
        const manifest = await fetch('./data/local-factorio-build.json')
        if (manifest.ok && manifest.headers.get('Content-Type')?.includes('application/json')) {
            const { locales } = await manifest.json()
            const file = locales?.[language]
            if (typeof file === 'string' && /^data(?:\.[a-zA-Z-]+)?\.json$/.test(file))
                filename = file
        }
    }
    const response = await fetch('./data/' + filename)
    if (!response.ok)
        throw new Error(
            language === 'en'
                ? 'The local game data could not be loaded.'
                : '无法加载本机游戏数据。'
        )
    return response.text()
}
