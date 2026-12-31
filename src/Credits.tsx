import { dependencies, devDependencies } from '../package.json'
import { Popup } from './Popup.tsx'

const NOTICES = `${import.meta.env.BASE_URL}licenses/`

const Packages = ({ names }: { names: string[] }) => (
  <ul>
    {names.map((name) => (
      <li key={name}>
        <a href={`https://www.npmjs.com/package/${name}`}>{name}</a>
      </li>
    ))}
  </ul>
)

/** Lists what the site is made with. */
export const Credits = () => (
  <Popup title="Credits">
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
  </Popup>
)
