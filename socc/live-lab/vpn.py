"""WireGuard rehearsal network wholly inside the native guest."""
import os
from pathlib import Path
import subprocess
import sys

SERVER = 'socc-vpn-gw'
CLIENTS = ('socc-vpn-client', 'socc-vpn-denied')
TARGET = '10.251.0.1'


def command(*argv, ns=None, data=None, check=True):
    args = ['ip', 'netns', 'exec', ns, *argv] if ns else argv
    return subprocess.run(args, input=data, capture_output=True, text=True, timeout=5, check=check)


class VPN:
    def __init__(self):
        self.service = None
        command('modprobe', 'wireguard', check=False)
        root = Path('/run/socc-vpn-keys')
        root.mkdir(mode=0o700)
        public = {}
        for ns in (SERVER, *CLIENTS):
            command('ip', 'netns', 'add', ns)
            command('ip', 'link', 'set', 'lo', 'up', ns=ns)
            command('ip', 'link', 'add', 'wg0', 'type', 'wireguard', ns=ns)
            private = command('wg', 'genkey').stdout.strip()
            fd = os.open(root/ns,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
            with os.fdopen(fd,'w') as output:
                output.write(private+'\n')
            public[ns] = command('wg','pubkey',data=private+'\n').stdout.strip()
            command('wg','set','wg0','private-key',str(root/ns),ns=ns)
        for number, client in enumerate(CLIENTS,1):
            command('ip','link','add','vpn-edge','netns',client,'type','veth','peer','name',f'underlay{number}','netns',SERVER)
            command('ip','addr','add',f'10.250.{number}.1/30','dev',f'underlay{number}',ns=SERVER)
            command('ip','link','set',f'underlay{number}','up',ns=SERVER)
            command('ip','addr','add',f'10.250.{number}.2/30','dev','vpn-edge',ns=client)
            command('ip','link','set','vpn-edge','up',ns=client)
            command('ip','addr','add',f'10.251.0.{number+1}/32','dev','wg0',ns=client)
            command('ip','link','set','wg0','up',ns=client)
            command('ip','route','add',TARGET+'/32','dev','wg0',ns=client)
            command('wg','set','wg0','peer',public[SERVER],'allowed-ips',TARGET+'/32',
                    'endpoint',f'10.250.{number}.1:51820',ns=client)
        command('ip','addr','add',TARGET+'/24','dev','wg0',ns=SERVER)
        command('wg','set','wg0','listen-port','51820','peer',public[CLIENTS[0]],
                'allowed-ips','10.251.0.2/32',ns=SERVER)
        command('nft','add','table','inet','socc_vpn',ns=SERVER)
        command('nft','add','chain','inet','socc_vpn','input',
                '{ type filter hook input priority 0; policy accept; }',ns=SERVER)
        command('nft','add','rule','inet','socc_vpn','input','iifname','!=','wg0','tcp','dport','18080','drop',ns=SERVER)
        self.enable()
        self.service = subprocess.Popen(['ip','netns','exec',SERVER,sys.executable,'-c',
            'import http.server; http.server.HTTPServer(("10.251.0.1",18080),'
            'type("Protected",(http.server.BaseHTTPRequestHandler,),{"do_GET":'
            'lambda self:(self.send_response(204),self.end_headers())})).serve_forever()'],
            stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)

    def enable(self):
        command('ip','link','set','wg0','up',ns=SERVER)
        if self.service is not None:
            # Avoid waiting for the peer's old session to age out after a test outage.
            client=CLIENTS[0]
            command('ip','link','set','wg0','down',ns=client)
            command('ip','link','set','wg0','up',ns=client)
            command('ip','route','replace',TARGET+'/32','dev','wg0',ns=client)

    def disable(self):
        command('ip','link','set','wg0','down',ns=SERVER)

    def measure(self):
        def reach(ns):
            return command('curl','--silent','--fail','--noproxy','*','--max-time','1.0',
                           'http://'+TARGET+':18080/',ns=ns,check=False).returncode==0
        authorized = reach(CLIENTS[0])
        unauthorized = reach(CLIENTS[1])
        rows = command('wg','show','wg0','latest-handshakes',ns=SERVER,check=False)
        handshake = any(line.split()[-1].isdigit() and int(line.split()[-1])>0
                        for line in rows.stdout.splitlines() if line.strip())
        route = command('ip','route','get',TARGET,ns=CLIENTS[0],check=False)
        return {'scope':'isolated-wireguard','authorizedReachable':authorized,'unauthorizedReachable':unauthorized,
                'handshakeObserved':handshake,'protectedRouteThroughTunnel':route.returncode==0 and ' dev wg0 ' in route.stdout,
                'protectedServiceRunning':self.service is not None and self.service.poll() is None}
