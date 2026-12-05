Feature: Opt-in messages-compatible login with its own endpoint and credential
  This feature checks the opt-in experimental messages-compatible login of the kogen program against local HTTPS fixture servers that stand in for a Messages endpoint and an OpenAI-compatible endpoint.

  Scenario: A messages-compatible role completes a streamed tool round-trip after its own login
    Given login-messages-compatible: the kogen program is built and the machine has an empty home
    And login-messages-compatible: a messages fixture server is listening on a local HTTPS port
    When login-messages-compatible: kogen provider login messages-compatible is run with the messages fixture base URL and the fake key "FAKE-MESSAGES-KEY"
    And login-messages-compatible: a role with provider messages-compatible for the messages fixture is run
    Then login-messages-compatible: the messages-compatible login exits 0 and prints neither key nor credential contents
    And login-messages-compatible: the messages fixture received 2 streamed requests, all at "/v1/messages" with the header "x-api-key" equal to "FAKE-MESSAGES-KEY"
    And login-messages-compatible: the first answer was a streamed tool_use and the second request carried its tool_result
    And login-messages-compatible: the role finished with the final text "Fixture final answer"

  Scenario: The messages-compatible login is a credential separate from openai-compatible
    Given login-messages-compatible: the kogen program is built and the machine has an empty home
    And login-messages-compatible: a messages fixture server is listening on a local HTTPS port
    And login-messages-compatible: a chat fixture server is listening on a local HTTPS port
    When login-messages-compatible: kogen provider login openai-compatible is run with the chat fixture base URL and the fake key "FAKE-CHAT-KEY"
    And login-messages-compatible: kogen provider login messages-compatible is run with the messages fixture base URL and the fake key "FAKE-MESSAGES-KEY"
    And login-messages-compatible: a role with provider openai-compatible for the chat fixture is run
    And login-messages-compatible: a role with provider messages-compatible for the messages fixture is run
    Then login-messages-compatible: the openai-compatible login exits 0 and prints neither key nor credential contents
    And login-messages-compatible: the messages-compatible login exits 0 and prints neither key nor credential contents
    And login-messages-compatible: the chat fixture received requests with the header "authorization" equal to "Bearer FAKE-CHAT-KEY" and no request with the other key
    And login-messages-compatible: the messages fixture received requests with the header "x-api-key" equal to "FAKE-MESSAGES-KEY" and no request with the other key
    And login-messages-compatible: the messages-compatible role finished with a final text

  Scenario: A messages-compatible role without a saved login names the login command
    Given login-messages-compatible: the kogen program is built and the machine has an empty home
    And login-messages-compatible: a messages fixture server is listening on a local HTTPS port
    And login-messages-compatible: a chat fixture server is listening on a local HTTPS port
    When login-messages-compatible: kogen provider login openai-compatible is run with the chat fixture base URL and the fake key "FAKE-CHAT-KEY"
    And login-messages-compatible: a role with provider messages-compatible for the messages fixture is run
    And login-messages-compatible: kogen provider login messages-compatible is run with the messages fixture base URL and the fake key "FAKE-MESSAGES-KEY"
    Then login-messages-compatible: the messages-compatible role run failed with a message containing "kogen provider login messages-compatible"
    And login-messages-compatible: the messages fixture received no request
    And login-messages-compatible: the chat fixture received no request
    And login-messages-compatible: the messages-compatible login exits 0 and prints neither key nor credential contents

  Scenario: The provider list shows the experimental messages-compatible login and never the key
    Given login-messages-compatible: the kogen program is built and the machine has an empty home
    And login-messages-compatible: a messages fixture server is listening on a local HTTPS port
    When login-messages-compatible: kogen provider login messages-compatible is run with the messages fixture base URL and the fake key "FAKE-MESSAGES-KEY"
    And login-messages-compatible: kogen provider list is run
    Then login-messages-compatible: the kogen provider list output has a messages-compatible line with the login state and the word experimental
    And login-messages-compatible: the fake key "FAKE-MESSAGES-KEY" appears in no output of the login or the list

  Scenario: An existing openai-compatible login keeps working and is not labeled experimental
    Given login-messages-compatible: the kogen program is built and the machine has an empty home
    And login-messages-compatible: a chat fixture server is listening on a local HTTPS port
    When login-messages-compatible: kogen provider login openai-compatible is run with the chat fixture base URL and the fake key "FAKE-CHAT-KEY"
    And login-messages-compatible: a role with provider openai-compatible for the chat fixture is run
    And login-messages-compatible: kogen provider list is run
    Then login-messages-compatible: the openai-compatible login exits 0 and prints neither key nor credential contents
    And login-messages-compatible: the chat fixture received requests with the header "authorization" equal to "Bearer FAKE-CHAT-KEY" and no request with the other key
    And login-messages-compatible: the openai-compatible role finished with a final text
    And login-messages-compatible: the kogen provider list output has an openai-compatible line saying key saved without experimental and no messages-compatible line
