import { useRef } from 'react'
import { dependencies, devDependencies } from '../package.json'

const NOTICES = `${import.meta.env.BASE_URL}licenses/`

function Packages({ names }: { names: string[] }) {
  return (
    <ul>
      {names.map((name) => (
        <li key={name}>
          <a href={`https://www.npmjs.com/package/${name}`}>{name}</a>
        </li>
      ))}
    </ul>
  )
}

/** A quiet button that lists what the site is made with. */
export function Credits() {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button className="quiet" onClick={() => dialog.current?.showModal()}>
        Credits
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="credits"
        // The inner div fills the dialog, so only a click outside lands on the dialog itself.
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div>
          <h2 id="credits">Credits</h2>
          <h3>Libraries in this site</h3>
          <Packages names={Object.keys(dependencies)} />
          <h3>Tools used to build it</h3>
          <Packages names={Object.keys(devDependencies)} />
          <h3>Also</h3>
          <ul>
            <li>Shader noise after Inigo Quilez</li>
            <li>Elevation from NASA MOLA, via USGS</li>
          </ul>
          <p className="note">
            License notices: <a href={`${NOTICES}libraries.txt`}>libraries</a>, <a href={`${NOTICES}noise.txt`}>shader noise</a>
          </p>
          <button onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </dialog>
    </>
  )
}
