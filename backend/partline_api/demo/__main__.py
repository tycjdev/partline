from partline_api.db import SessionLocal
from partline_api.demo import DEMO_ACCOUNTS, seed

with SessionLocal() as db:
    if seed(db):
        print("Demo store created. Sign in with:")
        for role, _name, email, password, _c in DEMO_ACCOUNTS:
            print(f"  {role:6} {email}  {password}")
    else:
        print("The store already has accounts, so no demo data was added.")
