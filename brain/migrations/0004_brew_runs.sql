ALTER TABLE toast_runs RENAME TO brew_runs;
ALTER TABLE toast_run_steps RENAME TO brew_run_steps;

UPDATE brew_runs SET status = 'brewed' WHERE status = 'toasted';
UPDATE brew_run_steps SET step = 'brew' WHERE step = 'toast';
