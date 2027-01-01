-- Run by deploy.yml with psql -v token=… . Creates the secret, or updates it when the token changed.
SELECT vault.create_secret(:'token', 'health_token') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'health_token');
SELECT vault.update_secret(id, :'token') FROM vault.decrypted_secrets WHERE name = 'health_token' AND decrypted_secret <> :'token';
