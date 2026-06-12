import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { AppProvider } from './components/AppContext'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import CourseView from './pages/CourseView'
import StudentDetail from './pages/StudentDetail'
import GradingView from './pages/GradingView'
import Messages from './pages/Messages'
import AIReview from './pages/AIReview'
import Reports from './pages/Reports'
import Settings from './pages/Settings'
import SpeedGrader from './pages/SpeedGrader'

function App() {
  return (
    <AppProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/speedgrader/:courseId" element={<SpeedGrader />} />
        <Route path="/" element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="course/:courseId" element={<CourseView />} />
          <Route path="student/:studentId" element={<StudentDetail />} />
          <Route path="grading" element={<SpeedGrader embedded />} />
          <Route path="messages" element={<Messages />} />
          <Route path="ai-review" element={<AIReview />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<Settings />} />
        </Route>
      </Routes>
    </BrowserRouter>
    </AppProvider>
  )
}

export default App
