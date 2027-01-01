const PATHS = {
  car: 'M4 17v-5l2-5h12l2 5v5zM4 12h16M7 17v2M17 17v2M7.5 14.5h.01M16.5 14.5h.01',
  cat: 'M5 10L4 3.5 9 6h6l5-2.5-1 6.5a7.6 7.6 0 1 1-14 0zM9 13h.01M15 13h.01M11 16.5h2',
  trip: 'M4 9h16v10H4zM9 9V5h6v4M8 9v10M16 9v10',
  bank: 'M3 10l9-6 9 6M5 10v8M12 10v8M19 10v8M3 20h18',
  chart: 'M3 17l6-6 4 4 8-9M15 6h6v6',
  team: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  food: 'M6 3v7a3 3 0 0 0 6 0V3M9 3v18M17 3c-2 2-2.5 5-2.5 8H18V3zM18 11v10',
  home: 'M4 11l8-7 8 7v9H4zM10 20v-5h4v5',
  train: 'M7 4h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM5 11h14M8 21l2-4M16 21l-2-4',
  bag: 'M5 8h14l1 12H4zM9 8a3 3 0 0 1 6 0',
  fun: 'M12 4l2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z',
  drop: 'M12 3c4 5 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 2-6 6-11z',
  phone: 'M8 3h8v18H8zM11 18h2',
  health: 'M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20z',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  pay: 'M4 7h16v10H4zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  card: 'M3 6h18v12H3zM3 10h18',
  wallet: 'M3 7h15a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM3 7l11-3v3M16 13.5h.01',
  plus: 'M12 5v14M5 12h14',
  down: 'M5 9l7 7 7-7',
  left: 'M15 5l-7 7 7 7',
  tune: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
  check: 'M5 13l5 5L20 7',
} as const
export type IconName = keyof typeof PATHS

export const Icon = ({ name, className }: { name: IconName; className?: string }) => (
  <svg className={`i${className ? ` ${className}` : ''}`} viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

export const Badge = ({ name, color }: { name: IconName; color: string }) => (
  <span className="ico" style={{ background: color }}><Icon name={name} /></span>
)

const CATEGORY_ICON: Record<string, IconName> = {
  'cat-food': 'food', 'cat-daily': 'bag', 'cat-housing': 'home', 'cat-utility': 'drop', 'cat-telecom': 'phone', 'cat-transport': 'train',
  'cat-medical': 'health', 'cat-leisure': 'fun', 'cat-salary': 'pay', 'cat-other-in': 'pay',
}
/** 費目の色。輪の中で隣り合っても見分けられる順に並べる */
export const COLORS = ['#ffc83d', '#4fc272', '#b79cff', '#6fb7ff', '#ff9ad0', '#3fd0c9', '#ff7a66', '#d7e36a', '#c3a58a', '#a9b4bd']
export const REST_COLOR = '#8b958e'

export const categoryLook = (id: string, all: ReadonlyArray<{ id: string }>): { icon: IconName; color: string } => {
  const i = all.findIndex((c) => c.id === id)
  return { icon: CATEGORY_ICON[id] ?? 'dots', color: i < 0 ? REST_COLOR : COLORS[i % COLORS.length] }
}
