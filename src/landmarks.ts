export interface Landmark {
  name: string
  lat: number
  lon: number
  /** Camera distance in Mars radii. */
  distance: number
}

export const LANDMARKS: Landmark[] = [
  { name: 'Olympus Mons', lat: 18.65, lon: -133.8, distance: 0.6 },
  { name: 'Hellas Basin', lat: -42.4, lon: 70.5, distance: 1.4 },
  { name: 'Valles Marineris', lat: -10, lon: -66, distance: 1.2 },
  { name: 'Gale Crater', lat: -5.4, lon: 137.8, distance: 0.2 },
  { name: 'Jezero Crater', lat: 18.4, lon: 77.5, distance: 0.2 },
  { name: 'North Pole', lat: 89, lon: 0, distance: 1 },
  { name: 'South Pole', lat: -87, lon: 0, distance: 1.2 },
]
