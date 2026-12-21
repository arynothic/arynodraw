import { create } from 'zustand';
import type { Tool } from '@aryno/types';
import type { Camera } from '@/features/editor/geometry';

interface EditorUI {
  tool: Tool;
  camera: Camera;
  selected: string[];
  snap: boolean;
  stickyTool: boolean;
  setTool: (tool: Tool) => void;
  setCamera: (camera: Camera) => void;
  setSelected: (selected: string[]) => void;
  setSnap: (snap: boolean) => void;
  toggleSticky: () => void;
  reset: () => void;
}
const initial = { tool: 'select' as Tool, camera: { x: 0, y: 0, zoom: 1 }, selected: [], snap: false, stickyTool: false };

export const useEditor = create<EditorUI>((set) => ({
  ...initial,
  setTool: (tool) => set({ tool }),
  setCamera: (camera) => set({ camera }),
  setSelected: (selected) => set({ selected }),
  setSnap: (snap) => { localStorage.setItem('aryno:snap', String(snap)); set({ snap }); },
  toggleSticky: () => set((current) => ({ stickyTool: !current.stickyTool })),
  reset: () => set({ ...initial, snap: localStorage.getItem('aryno:snap') === 'true' }),
}));
