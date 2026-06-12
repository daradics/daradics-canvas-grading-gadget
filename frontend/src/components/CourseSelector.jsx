import { useApp } from './AppContext'

export default function CourseSelector({ value, onChange, className = '' }) {
  const { courses } = useApp()

  return (
    <select
      value={value || ''}
      onChange={(e) => onChange(Number(e.target.value))}
      className={`border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-300 ${className}`}
    >
      {courses.map((c) => (
        <option key={c.id} value={c.id}>
          {c.course_code} — {c.name}
        </option>
      ))}
    </select>
  )
}
