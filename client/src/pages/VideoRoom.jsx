import { Link, useParams } from 'react-router-dom'
import { useFetch, Loading } from '../ui.jsx'
import { useAuth, homeFor } from '../auth.jsx'

export default function VideoRoom() {
  const { id } = useParams()
  const { user } = useAuth()
  const { data, error, loading } = useFetch(`/appointments/${encodeURIComponent(id)}/video`)
  const back = <Link className="btn-ghost" to={homeFor(user.role)}>Back to dashboard</Link>

  if (loading) return <Loading />
  if (error) return (
    <div className="card mx-auto max-w-lg text-center">
      <h1 className="mb-2 text-xl font-bold text-brand-dark">Video consultation</h1>
      <p className="mb-4 text-sm text-gray-600" role="alert">{error}</p>
      {back}
    </div>
  )
  // The display name is passed in the URL fragment (never sent to the server).
  const src = `${data.url}#userInfo.displayName=${encodeURIComponent(JSON.stringify(data.displayName))}&config.prejoinPageEnabled=true`
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-brand-dark">Video consultation</h1>
        <div className="flex flex-wrap gap-2">
          <a className="btn-ghost" href={data.url} target="_blank" rel="noopener noreferrer">Open in new tab</a>
          {back}
        </div>
      </div>
      <iframe title="Video consultation" src={src} allow="camera; microphone; fullscreen; display-capture; autoplay"
        className="h-[70dvh] w-full rounded-xl border border-gray-200 bg-black" />
      <p className="text-xs text-gray-500">
        Video is provided by {data.domain}. Only share this page with the person you are consulting.
        If the call does not load, allow camera and microphone access or use "Open in new tab".
      </p>
    </div>
  )
}
