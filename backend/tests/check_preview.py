"""Preview test setup diagnostics and single-use browser tickets; never logs secrets."""
from preview_support import BASE_URL, load, client, ticket

if __name__ == '__main__':
    accounts=load()
    admin=client(accounts['admin'])
    for role, user in load().items():
        s=client(user)
        r=s.get(BASE_URL+'/api/me', timeout=60)
        data=r.json()
        if not data.get('tenant') and role=='other':
            created=s.post(BASE_URL+'/api/onboarding',json={'name':'TEST_Cais Other Tenant','sector':data['sectors'][0]['key'],'demo':False},timeout=60)
            assert created.status_code==201
            data=s.get(BASE_URL+'/api/me',timeout=60).json()
        if not data.get('tenant') and role=='member':
            pending=admin.get(BASE_URL+'/api/team',timeout=60).json()['invites']
            invite=next((i for i in pending if i['email']==user['email']),None)
            if not invite:
                created=admin.post(BASE_URL+'/api/team/invites',json={'email':user['email'],'role':'member'},timeout=60)
                assert created.status_code==201
                invite=created.json()
            accepted=s.post(BASE_URL+'/api/invites/'+invite['id']+'/accept',timeout=60)
            assert accepted.status_code==200
            data=s.get(BASE_URL+'/api/me',timeout=60).json()
        print(role, r.status_code, 'role:',data.get('role'),'tenant:',(data.get('tenant') or {}).get('name'))
    ticket()
    print('Fresh admin ticket saved')