import unittest
from unittest.mock import patch, Mock
import retain as r

a,b,c,d=[r.repo+x*40 for x in 'abcd']

class TestRetention(unittest.TestCase):
    def test_rotation(self):
        self.assertEqual(r.rotate([a,b],a),[a,b])
        self.assertEqual(r.rotate([a,b],b),[b,a])
        self.assertEqual(r.rotate([a,b,c],d),[d,a,b,c])
        with self.assertRaises(ValueError): r.rotate([a,'other:latest'],b)

    def test_cleanup(self):
        for used,changed in [(False,False),(True,False),(False,True)]:
            state=Mock()
            state.read_text.return_value=r.json.dumps([a,b])
            image=dict(Id='id',RepoTags=[b],RepoDigests=[r.repo[:-1]+'@sha256:abc'])
            def command(*args):
                if args[1]=='ps': return 'container' if used else ''
                if args[2]=='ls': return '\n'.join([a,b,c,d])
                return ''
            with patch.object(r,'state',state),patch.object(r,'save'),patch.object(r,'inspect',return_value=image),patch.object(r,'healthy',side_effect=[c,d if changed else c]),patch.object(r,'run',side_effect=command) as run:
                if changed:
                    with self.assertRaises(RuntimeError): r.main()
                else: r.main()
                self.assertEqual([x.args for x in run.call_args_list if 'rm' in x.args],
                                 [] if used or changed else [('docker','image','rm',b)])
