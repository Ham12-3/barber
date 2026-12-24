-- Runs only when the local database is reset. Lets the app connect locally.
-- Never run this file against a hosted database.
alter role app_login login password 'local_app_password';
