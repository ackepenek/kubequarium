// A cartoon with its words: three short steps, and the one that plays now is bright. The drawings are in story-art.js, the clock is in story.css.
import { scene } from './story-art.js';
import { draw, el } from './ui.js';

// Only what is true for each case of the scene. The exact reason is in the text beside it.
export const STEPS = {
  crash: ['The program starts', 'It breaks', 'Kubernetes starts it again'],
  stops: ['The program starts', 'It ends and leaves', 'Kubernetes brings it back'],
  oom: ['It takes more and more memory', 'It goes over the limit', 'So it is stopped'],
  near: ['It uses memory', 'It is close to the limit', 'At the limit it would be stopped'],
  image: ['Kubernetes looks for the package', 'It cannot get it', 'So the program cannot start'],
  config: ['Kubernetes reads the settings', 'Something is missing or wrong', 'So the program cannot start'],
  noroom: ['The box looks for a ship', 'No ship can take it', 'So it waits'],
  notready: ['The program runs', 'Its health check says no', 'So it gets no requests'],
  failed: ['The program works', 'It stops with a problem', 'Nobody starts it again'],
  unknown: ['Kubernetes calls the ship', 'It gives no good answer', 'Nobody knows how its boxes are'],
  closed: ['The ship is closed for new boxes', 'A new box must go elsewhere', 'The boxes on it stay'],
  ship: ['The ship carries your boxes', 'It has a problem', 'Kubernetes may take boxes off'],
  way: ['A request comes', 'Nobody is there', 'It goes back without an answer'],
};

// The parts of a cartoon. When nothing is wrong there are no steps.
export const cartoon = (name) => [draw(scene(name)), STEPS[name] && el('ol', { class: 'story-steps' }, STEPS[name].map((text) => el('li', null, el('span', null, text))))].filter(Boolean);
