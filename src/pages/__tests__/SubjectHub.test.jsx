// @vitest-environment jsdom
/**
 * Trello C7: the subject page should surface the spec-coverage figure
 * qa_decks.py / build_curriculum_from_decks.py computes, once it's on the
 * curriculum doc for that subject.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SubjectHub from '../SubjectHub.jsx';

const subject = { id: 's1', name: 'Biology', level: 'GCSE' };

vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: () => ({ id: 's1' }),
    useNavigate: () => vi.fn(),
    useSearchParams: () => [new URLSearchParams()],
  };
});
vi.mock('../../contexts/AuthContext.jsx', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({
    subjects: [subject], topics: [], flashcards: [], questions: [], notes: [], reviews: [],
    addNote: vi.fn(), addTopic: vi.fn(), deleteFlashcard: vi.fn(), updateFlashcard: vi.fn(),
  }),
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('SubjectHub spec coverage', () => {
  it('shows the coverage line once the curriculum doc resolves one', async () => {
    vi.doMock('../../lib/curriculum.js', () => ({
      getCurriculum: async () => ({ specCoverage: 0.84 }),
    }));
    render(<MemoryRouter><SubjectHub /></MemoryRouter>);

    await waitFor(() => expect(screen.getByText(/84% of the CCEA spec/)).toBeTruthy());
  });

  it('shows nothing when the subject has no curriculum doc yet', async () => {
    vi.doMock('../../lib/curriculum.js', () => ({ getCurriculum: async () => null }));
    render(<MemoryRouter><SubjectHub /></MemoryRouter>);

    await waitFor(() => expect(screen.getByText('Biology')).toBeTruthy());
    expect(screen.queryByText(/% of the CCEA spec/)).toBeNull();
  });
});
