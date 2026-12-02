import { Navigate } from 'react-router-dom'
import { canReview } from '../lib/reviewAccess'

/** Admins and GAMSAT reviewers only. */
export default function ReviewerRoute({ profile, children }) {
  if (!profile) return <Navigate to="/home" replace />
  if (!canReview(profile)) return <Navigate to="/question-bank" replace />
  return children
}
