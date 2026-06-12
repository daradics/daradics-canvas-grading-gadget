import { useState } from 'react'
import { Outlet, NavLink, useLocation } from 'react-router-dom'
import ErrorBoundary from './ErrorBoundary'
import ThemeToggle from './ThemeToggle'
import { useApp } from './AppContext'

const staticNavTop = []
const staticNavBottom = [
  { to: '/grading', label: 'Grading' },
  { to: '/messages', label: 'Messages' },
  { to: '/reports', label: 'Reports' },
  { to: '/settings', label: 'Settings' },
]

export default function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    return localStorage.getItem('gw_sidebar_collapsed') === 'true'
  })
  const location = useLocation()
  const isFullBleed = location.pathname === '/grading'
  const { courses, terms, selectedTermId, setSelectedTermId, syncingCourses } = useApp()

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      localStorage.setItem('gw_sidebar_collapsed', String(!prev))
      return !prev
    })
  }

  const selectedTermName = selectedTermId
    ? terms.find((t) => t.id === selectedTermId)?.name
    : null

  const navLinkClass = ({ isActive }) =>
    `block px-3 py-2 rounded-md text-sm font-medium ${
      isActive ? 'bg-primary text-white' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
    }`

  return (
    <div className="flex h-screen bg-gray-50 dark:bg-gray-900">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-30 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={`fixed md:static inset-y-0 left-0 z-40 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 flex flex-col transform transition-all duration-200 ${
        sidebarCollapsed ? 'md:w-0 md:border-r-0 md:overflow-hidden' : 'w-64'
      } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0`}>
        <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between min-w-[16rem]">
          <h1 className="text-xl font-bold text-primary">Canvas Grading</h1>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <button
              onClick={toggleSidebarCollapsed}
              className="hidden md:block p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
              title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
              </svg>
            </button>
            <button
              onClick={() => setSidebarOpen(false)}
              className="md:hidden text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 text-xl"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Term selector */}
        {terms.length > 0 && (
          <div className="px-4 py-2 border-b border-gray-200 dark:border-gray-700">
            <select
              value={selectedTermId || ''}
              onChange={(e) => setSelectedTermId(e.target.value ? Number(e.target.value) : null)}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-2 py-1.5 text-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary"
            >
              <option value="">All Terms</option>
              {terms.filter((t) => t.is_active !== false).map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
        )}

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {staticNavTop.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setSidebarOpen(false)}
              className={navLinkClass}
            >
              {item.label}
            </NavLink>
          ))}

          {/* Dynamic course links */}
          <div className="pt-2 pb-1">
            <span className="px-3 text-xs font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
              Courses{selectedTermName ? ` — ${selectedTermName}` : ''}
            </span>
          </div>
          {courses.length > 0 ? (
            courses.map((course) => {
              const isSyncing = syncingCourses.has(course.id)
              return (
                <NavLink
                  key={course.id}
                  to={`/course/${course.id}`}
                  onClick={() => setSidebarOpen(false)}
                  className={navLinkClass}
                >
                  <span className="flex items-center gap-2">
                    {course.course_code}
                    {isSyncing && (
                      <svg className="animate-spin h-3.5 w-3.5 text-primary flex-shrink-0" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                    )}
                  </span>
                </NavLink>
              )
            })
          ) : (
            <p className="px-3 py-1 text-xs text-gray-400 dark:text-gray-500">No courses synced yet</p>
          )}

          <div className="pt-2" />
          {staticNavBottom.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setSidebarOpen(false)}
              className={navLinkClass}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header — mobile always, desktop when sidebar collapsed */}
        <header className={`${sidebarCollapsed ? '' : 'md:hidden'} bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex items-center gap-3`}>
          <button
            onClick={() => {
              if (window.innerWidth >= 768) toggleSidebarCollapsed()
              else setSidebarOpen(true)
            }}
            className="p-1 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <h1 className="text-lg font-bold text-primary">Canvas Grading</h1>
          {sidebarCollapsed && <div className="hidden md:block ml-auto"><ThemeToggle /></div>}
        </header>
        <main className={`flex-1 ${isFullBleed ? 'overflow-hidden' : 'overflow-auto p-4 md:p-6'}`}>
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}
