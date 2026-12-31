import { useState } from 'react'
import { Popup } from './Popup.tsx'

type Entry = [question: string, answer: string]

const APP: Entry[] = [
  [
    'What is the difference between Sandbox and Realistic?',
    'Sandbox lets you change anything, with no limits. Realistic uses only the water and CO2 that Mars is known to have, lets the controls affect each other, and adds a slider for time passed.',
  ],
  [
    'How accurate is this?',
    'The terrain is real, measured from orbit. The climate, water and plants come from simplified models: some numbers are published and others are our estimates. Pick a scenario and press the i button to see what it assumes.',
  ],
  [
    'Why do the mountains look so tall?',
    'Heights are drawn 5 times larger than life, because Mars would look almost smooth from this far away. Set Height exaggeration to 1× to see its true shape.',
  ],
  [
    'Why do some low places stay dry when I raise the sea?',
    'The sea starts near the north pole and only fills places it can flow into. A deep basin such as Hellas stays dry until the water rises over the land around it.',
  ],
  [
    'How do I save or share my Mars?',
    'The address bar always holds your settings and view. Bookmark the page, or use Copy link to this Mars at the bottom of the controls.',
  ],
]

const MARS: Entry[] = [
  [
    'Why does the north have fewer craters than the south?',
    'Its surface is younger. Lava and sediment buried the northern lowlands after the heaviest bombardment, which ended roughly 3.8 billion years ago. Faint dips in the plains show that many old craters are still there underneath.',
  ],
  [
    'Why is the north so much lower?',
    'Nobody is sure. One giant impact early on may have formed the lowlands, or movement deep inside the planet may have made the crust thinner there. Color by elevation shows the difference well.',
  ],
  [
    'Why is Mars red?',
    'Its dust and soil are rich in iron that has rusted. Wind has spread a thin layer of that dust over most of the planet.',
  ],
  [
    'What is the long scar near the equator?',
    'Valles Marineris, a system of canyons about 4,000 km long and up to 7 km deep. It probably began as cracks when the crust stretched, and landslides and erosion then widened it.',
  ],
  [
    'Did Mars ever have rivers and seas?',
    'Rivers and lakes, yes: dry valleys, deltas and lake beds are still there. Whether an ocean covered the north is debated. The Ancient ocean scenario shows one proposed shoreline.',
  ],
  [
    'Could we really terraform Mars?',
    'Not with what we know of today. All the known CO2 on Mars would give about 20 mbar of air, and Earth has about 1,000. Try the scenario Use everything Mars has.',
  ],
  [
    'Could we move more CO2 to Mars?',
    'In principle, but the amount is staggering. Air as thick as Earth’s would take about 4 million billion tonnes. All the CO2 in Earth’s air would add less than 1 mbar. Venus has more than enough, but nobody knows how to move it. Comets carry some, but it would take over 100,000 of them, each 10 km wide, if a tenth of each were CO2. To see what thicker air would do, raise Air pressure in Sandbox.',
  ],
  [
    'Could engineered plants or machines make the air?',
    'Oxygen, yes, but very slowly. Mars has plenty locked in its ice, rock and CO2, and a NASA rover has made a little from the air there. Enough for Earth-like air would take plants thousands of years at the very least. CO2 is harder, because little of it is easy to reach. Plants would not help with that, since they use up CO2 to make oxygen.',
  ],
  [
    'Could we live in air thinner than Earth’s?',
    'Yes, if it held enough oxygen. Some towns on Earth manage with about half of sea level pressure, and Apollo crews lived in about a third of it, breathing nearly pure oxygen. Thick CO2 air could replace the pressure suit with an oxygen mask and warm clothes, but you could not breathe it.',
  ],
  [
    'Would we need to restart Mars’s magnetic core first?',
    'No. Mars loses air so slowly that a new atmosphere would last many millions of years without a magnetic field. Venus has no field of its own, yet its air is about 90 times thicker than Earth’s. A field would block some radiation, but thick air does most of that work. Nobody knows a practical way to restart the core anyway.',
  ],
  [
    'Is there any way to get enough gas?',
    'Not with today’s technology, but some ideas work on paper. Splitting about a third of the known ice could give enough oxygen to breathe, but would take around 40,000 years of all the energy people use now. Nitrogen could come from Venus or Saturn’s moon Titan, and more CO2 from comets or deep rock, all on an enormous scale. Domes or roofed valleys need only a tiny fraction of the gas, so they are far more realistic.',
  ],
]

const Questions = ({ entries }: { entries: Entry[] }) =>
  entries.map(([question, answer]) => (
    <details key={question} name="faq">
      <summary>{question}</summary>
      <p className="note">{answer}</p>
    </details>
  ))

const TABS = [
  { name: 'Using the map', entries: APP },
  { name: 'About Mars', entries: MARS },
]

export function Faq() {
  const [tab, setTab] = useState(TABS[0])
  return (
    <Popup title="FAQ" wide>
      <div className="views" role="group" aria-label="Topic">
        {TABS.map((t) => (
          <button key={t.name} aria-pressed={t === tab} onClick={() => setTab(t)}>
            {t.name}
          </button>
        ))}
      </div>
      <Questions entries={tab.entries} />
    </Popup>
  )
}
