/*
 * Copyright Camunda Services GmbH and/or licensed to Camunda Services GmbH
 * under one or more contributor license agreements. See the NOTICE file
 * distributed with this work for additional information regarding copyright
 * ownership. Camunda licenses this file to you under the Apache License,
 * Version 2.0; you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package io.orqueio.bpm.spring.boot.starter.webapp.filter;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.Before;
import org.junit.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

public class AppendTrailingSlashFilterTest {

  private AppendTrailingSlashFilter filter;

  @Before
  public void setUp() {
    filter = new AppendTrailingSlashFilter();
  }

  @Test
  public void shouldRedirectAppPathToTrailingSlash() throws Exception {
    MockHttpServletRequest request = new MockHttpServletRequest("GET", "/app");
    request.setContextPath("");
    request.setServletPath("/app");
    MockHttpServletResponse response = new MockHttpServletResponse();
    MockFilterChain chain = new MockFilterChain();

    filter.doFilter(request, response, chain);

    assertThat(response.getStatus()).isEqualTo(302);
    assertThat(response.getRedirectedUrl()).isEqualTo("/app/");
  }

  @Test
  public void shouldRedirectWithContextPath() throws Exception {
    MockHttpServletRequest request = new MockHttpServletRequest("GET", "/orqueio/app/cockpit");
    request.setContextPath("/orqueio");
    request.setServletPath("/app/cockpit");
    MockHttpServletResponse response = new MockHttpServletResponse();
    MockFilterChain chain = new MockFilterChain();

    filter.doFilter(request, response, chain);

    assertThat(response.getStatus()).isEqualTo(302);
    assertThat(response.getRedirectedUrl()).isEqualTo("/orqueio/app/cockpit/");
  }

  @Test
  public void shouldUseNormalizedPathAndNotOpenRedirectWhenRawUriIsProtoRelative() throws Exception {
    // Container normalizes //evil.com/../app to servlet path /app; raw URI must not leak into redirect target
    MockHttpServletRequest request = new MockHttpServletRequest("GET", "//evil.com/../app");
    request.setContextPath("");
    request.setServletPath("/app");
    MockHttpServletResponse response = new MockHttpServletResponse();
    MockFilterChain chain = new MockFilterChain();

    filter.doFilter(request, response, chain);

    assertThat(response.getStatus()).isEqualTo(302);
    String location = response.getRedirectedUrl();
    assertThat(location).isEqualTo("/app/");
    assertThat(location).doesNotStartWith("//");
  }

}
