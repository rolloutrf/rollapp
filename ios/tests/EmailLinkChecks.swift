import Foundation

@main
struct EmailLinkChecks {
    static func main() {
        let token = String(repeating: "a", count: 43)
        let host = RollappURL.origin.absoluteString
        let signup = RollappURL.EmailLink.invitation
        let reset = RollappURL.EmailLink.recovery
        precondition(signup.token(in: host + "/register#invite=" + token) == token)
        precondition(reset.token(in: host + "/reset-password#token=" + token) == token)
        for (index, link) in CommandLine.arguments.dropFirst().enumerated() {
            precondition((index == 0 ? signup : reset).token(in: host + link) == token)
        }
        for link in ["https://example.org/register#invite=", "http://" + RollappURL.host + "/register#invite=",
                     host + "/register?invite=", host + "/register#invite=v1.", host + "/register#invite=x",
                     host + "/reset-password#token=", host + ":444/register#invite="] {
            precondition(signup.token(in: link + token) == nil)
        }
        print("PASS email invitation and reset links")
    }
}
