import { useRef } from 'react';
import s from '../screens/screens.module.css';
import { Close, Search } from './icons';
import sh from './shell.module.css';

interface SheetSearchProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

/**
 * Recherche en tête d'une feuille du bas. Pas de focus automatique : le clavier masquerait la liste
 * de ceux qui préfèrent la parcourir.
 */
export function SheetSearch({ label, value, onChange }: SheetSearchProps) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className={`${s.searchBox} ${sh.sheetSearch}`}>
      <label className={sh.sheetSearchField}>
        <Search />
        <span className="sr-only">{label}</span>
        <input
          ref={ref}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={label}
          autoComplete="off"
          autoCorrect="off"
          enterKeyHint="search"
          onKeyDown={(e) => {
            // La liste est déjà filtrée : « Rechercher » replie le clavier pour la montrer en entier.
            if (e.key === 'Enter') e.currentTarget.blur();
            // Échap efface d'abord la recherche ; un second Échap ferme la feuille.
            if (e.key === 'Escape' && value) {
              e.preventDefault();
              e.stopPropagation();
              onChange('');
            }
          }}
        />
      </label>
      {value && (
        <button
          type="button"
          className={sh.sheetSearchClear}
          aria-label="Effacer la recherche"
          onClick={() => {
            onChange('');
            ref.current?.focus();
          }}
        >
          <Close />
        </button>
      )}
    </div>
  );
}
