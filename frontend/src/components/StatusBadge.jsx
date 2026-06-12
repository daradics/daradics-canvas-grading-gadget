const STATUS_COLORS = {
  'on-track': 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  behind: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  failing: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
}

const STATUS_LABELS = {
  'on-track': 'On Track',
  behind: 'Behind',
  failing: 'Failing',
}

export { STATUS_COLORS, STATUS_LABELS }

export default function StatusBadge({ status, size = 'sm' }) {
  const sizeClass = size === 'xs' ? 'text-[10px] px-1.5 py-0.5' : 'text-xs px-2.5 py-0.5'
  return (
    <span className={`inline-flex items-center rounded-full font-medium ${sizeClass} ${STATUS_COLORS[status] || 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'}`}>
      {STATUS_LABELS[status] || status}
    </span>
  )
}
