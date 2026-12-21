import { newElement } from './document';
import type { BoardElement } from '@aryno/types';

export const templates = [
  { id: 'architecture', name: 'System architecture', nodes: ['Client', 'API gateway', 'Database'] },
  { id: 'microservices', name: 'Microservices', nodes: ['Gateway', 'Order service', 'Event bus'] },
  { id: 'flowchart', name: 'Flowchart', nodes: ['Start', 'Decision', 'Outcome'] },
  { id: 'mind-map', name: 'Mind map', nodes: ['Core idea', 'Research', 'Next steps'] },
  { id: 'database', name: 'Database ER diagram', nodes: ['Customers', 'Orders', 'Order items'] },
  { id: 'uml', name: 'UML diagram', nodes: ['Controller', 'Service', 'Repository'] },
  { id: 'network', name: 'Network diagram', nodes: ['Internet', 'Router', 'Private subnet'] },
  { id: 'brainstorm', name: 'Brainstorming', nodes: ['Ideas', 'Questions', 'Follow-ups'] },
  { id: 'journey', name: 'User journey', nodes: ['Discover', 'Evaluate', 'Complete'] },
  { id: 'agile', name: 'Agile planning', nodes: ['To do', 'In progress', 'Done'] },
] as const;

export function templateElements(id: string, x = 80, y = 130): BoardElement[] {
  const template = templates.find((entry) => entry.id === id);
  if (!template) return [];
  const colors = ['#eae5ff', '#def4ec', '#fff0ce'];
  const notes = template.nodes.map((label, i): BoardElement => ({
    ...newElement('sticky', { x: x + i * 235, y }, i + 1),
    type: 'sticky', width: 174, height: 100, fill: colors[i], text: label,
    fontSize: 18, fontFamily: 'sans-serif', align: 'center',
  }));
  const lanes = ['agile', 'brainstorm'].includes(id);
  const arrows = lanes ? [] : notes.slice(1).map((node, i): BoardElement => ({
    ...newElement('arrow', { x: notes[i].x + 174, y: y + 50 }, i + 4),
    type: 'arrow', points: [0, 0, 61, 0], width: 61, startId: notes[i].id, endId: node.id, arrowhead: 'end',
  }));
  return [...notes, ...arrows];
}
